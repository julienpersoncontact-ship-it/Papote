-- =====================================================================
-- Papote — base de données Supabase
-- À coller UNE fois dans Supabase : SQL Editor > New query > Run.
--
-- Le serveur ne voit jamais le contenu des messages ni des fichiers :
-- ils sont chiffrés dans Papote avant l'envoi (voir src/renderer/backend/e2ee.ts).
-- =====================================================================

-- ---------- Profils (un par compte) ----------
create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  email            text not null,
  display_name     text not null default '',
  avatar_path      text,
  status           text not null default 'online' check (status in ('online', 'busy', 'brb', 'away', 'phone', 'lunch', 'offline')),
  personal_message text not null default '' check (char_length(personal_message) <= 130),
  last_seen        timestamptz not null default now(),
  current_key_id   uuid
);

-- Clés publiques de chiffrement (historique : une nouvelle en cas de réinitialisation).
create table public.public_keys (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  jwk        jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.profiles
  add constraint profiles_current_key_fk foreign key (current_key_id) references public.public_keys (id);

-- Données privées de l'utilisateur (jamais visibles par ses contacts).
create table public.user_private (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  groups     jsonb not null default '{"groups": []}',
  -- Clé privée chiffrée avec la clé de récupération.
  key_backup jsonb,
  -- Clé de récupération gardée dans le compte : chaque appareil se déverrouille seul, sans rien taper.
  auto_key   text
);

-- ---------- Conversations (à deux) ----------
create table public.conversations (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  state           text not null check (state in ('invited', 'joined')),
  last_read_at    timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index on public.conversation_members (user_id);

create table public.messages (
  id              uuid primary key,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id       uuid not null references public.profiles (id) on delete cascade,
  sender_key_id   uuid not null references public.public_keys (id),
  recipient_key_id uuid not null references public.public_keys (id),
  iv              text not null,
  ciphertext      text not null check (char_length(ciphertext) <= 200000),
  created_at      timestamptz not null default now()
);
create index on public.messages (conversation_id, created_at desc);

-- ---------- Fonctions d'aide ----------
create or replace function public.is_member(conv uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversation_members where conversation_id = conv and user_id = auth.uid());
$$;

create or replace function public.is_joined(conv uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversation_members where conversation_id = conv and user_id = auth.uid() and state = 'joined');
$$;

create or replace function public.shares_conversation(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from conversation_members a join conversation_members b using (conversation_id)
    where a.user_id = auth.uid() and b.user_id = other
  );
$$;

-- Crée le profil automatiquement à l'inscription (Google ou e-mail).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(coalesce(new.email, ''), '@', 1))
  );
  insert into user_private (user_id) values (new.id);
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Ajouter un contact par son adresse e-mail (comme sur MSN).
-- Renvoie l'id de la conversation (existante ou nouvelle).
create or replace function public.add_contact(contact_email text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  other uuid;
  conv uuid;
begin
  if me is null then raise exception 'Non connecté'; end if;
  select id into other from profiles where lower(email) = lower(trim(contact_email));
  if other is null then raise exception 'Aucun compte Papote avec cette adresse.'; end if;
  if other = me then raise exception 'Tu ne peux pas t''ajouter toi-même.'; end if;

  select a.conversation_id into conv
  from conversation_members a join conversation_members b using (conversation_id)
  where a.user_id = me and b.user_id = other
  limit 1;

  if conv is null then
    insert into conversations default values returning id into conv;
    insert into conversation_members (conversation_id, user_id, state) values (conv, me, 'joined'), (conv, other, 'invited');
  else
    update conversation_members set state = 'joined' where conversation_id = conv and user_id = me;
  end if;
  return conv;
end;
$$;

-- « Je suis là » : Papote l'appelle chaque minute (heure du serveur, pas celle du PC).
create or replace function public.heartbeat()
returns void language sql security definer set search_path = public as $$
  update profiles set last_seen = now() where id = auth.uid();
$$;

-- « J'ai lu cette conversation ».
create or replace function public.mark_read(conv uuid)
returns void language sql security definer set search_path = public as $$
  update conversation_members set last_read_at = now() where conversation_id = conv and user_id = auth.uid();
$$;

-- Nombre de messages non lus par conversation.
create or replace function public.unread_counts()
returns table (conversation_id uuid, unread bigint) language sql stable security definer set search_path = public as $$
  select m.conversation_id, count(*)
  from messages m join conversation_members cm on cm.conversation_id = m.conversation_id and cm.user_id = auth.uid()
  where m.sender_id <> auth.uid() and m.created_at > cm.last_read_at
  group by m.conversation_id;
$$;

-- ---------- Règles d'accès (Row Level Security) ----------
alter table public.profiles enable row level security;
alter table public.public_keys enable row level security;
alter table public.user_private enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

-- Profils : je vois le mien et ceux des gens avec qui je partage une conversation.
create policy "profil visible" on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_conversation(id));
create policy "profil modifiable" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Clés publiques : lisibles par tout utilisateur connecté, je n'ajoute que les miennes.
create policy "clés lisibles" on public.public_keys for select to authenticated using (true);
create policy "ajout de ma clé" on public.public_keys for insert to authenticated with check (user_id = auth.uid());

-- Données privées : seulement moi.
create policy "privé lecture" on public.user_private for select to authenticated using (user_id = auth.uid());
create policy "privé écriture" on public.user_private for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "conversation visible" on public.conversations for select to authenticated using (public.is_member(id));

-- Membres : je vois les membres de mes conversations ; je ne touche qu'à ma propre ligne.
create policy "membres visibles" on public.conversation_members for select to authenticated using (public.is_member(conversation_id));
create policy "accepter / lu" on public.conversation_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "quitter" on public.conversation_members for delete to authenticated using (user_id = auth.uid());

-- Messages : lisibles par les membres ; j'écris seulement en mon nom, dans une conversation acceptée.
create policy "messages lisibles" on public.messages for select to authenticated using (public.is_member(conversation_id));
create policy "envoyer" on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_joined(conversation_id)
    and exists (select 1 from public.public_keys k where k.id = sender_key_id and k.user_id = auth.uid())
  );

-- L'e-mail sert à se faire ajouter : on ne peut pas le changer soi-même (sinon usurpation).
-- La clé courante doit être une de mes clés.
create or replace function public.guard_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.id <> old.id or new.email <> old.email then raise exception 'Modification interdite'; end if;
  if new.current_key_id is distinct from old.current_key_id
     and not exists (select 1 from public_keys where id = new.current_key_id and user_id = new.id) then
    raise exception 'Clé invalide';
  end if;
  return new;
end;
$$;
create trigger guard_profile_update before update on public.profiles
  for each row execute function public.guard_profile_update();

-- Empêche de modifier autre chose que son statut "invité → rejoint" et la date de lecture.
create or replace function public.guard_member_update()
returns trigger language plpgsql as $$
begin
  if new.conversation_id <> old.conversation_id or new.user_id <> old.user_id then
    raise exception 'Modification interdite';
  end if;
  return new;
end;
$$;
create trigger guard_member_update before update on public.conversation_members
  for each row execute function public.guard_member_update();

-- Quand quelqu'un quitte, la conversation disparaît aussi pour l'autre.
create or replace function public.cleanup_conversation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from conversations where id = old.conversation_id;
  return old;
end;
$$;
create trigger cleanup_conversation after delete on public.conversation_members
  for each row execute function public.cleanup_conversation();

-- ---------- Accès pour l'appli (les règles RLS ci-dessus décident ensuite ce que chacun voit) ----------
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke all on all tables in schema public from anon;

-- ---------- Temps réel ----------
alter publication supabase_realtime add table public.messages, public.profiles, public.conversation_members;
alter table public.conversation_members replica identity full;

-- ---------- Fichiers ----------
-- Pièces jointes (chiffrées) : dossier = id de la conversation.
insert into storage.buckets (id, name, public, file_size_limit) values ('attachments', 'attachments', false, 52428800)
  on conflict (id) do nothing;
-- Images de profil : publiques, dossier = id de l'utilisateur.
insert into storage.buckets (id, name, public, file_size_limit) values ('avatars', 'avatars', true, 5242880)
  on conflict (id) do nothing;

create policy "pj lecture" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy "pj envoi" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and public.is_joined(((storage.foldername(name))[1])::uuid));

create policy "avatar envoi" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar remplacement" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
