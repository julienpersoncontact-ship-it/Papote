-- Papote : réveille Papote Bot 🤖 quand on lui écrit ou qu'on l'ajoute.
-- À lancer une fois dans le SQL Editor, APRÈS avoir créé le compte du bot et sa fonction.
-- Remplace REMPLACE-PAR-TON-MOT-SECRET par le même mot que le secret BOT_HOOK_SECRET.

create extension if not exists pg_net;

create or replace function public.notify_bot()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  bot uuid := (select id from profiles where email = 'bot@papote.app');
begin
  if bot is null then return new; end if;
  -- Seulement ce qui concerne le bot : une invitation pour lui, ou un message dans une de ses conversations.
  if tg_table_name = 'conversation_members' then
    if new.user_id <> bot then return new; end if;
  else
    if new.sender_id = bot then return new; end if;
    if not exists (select 1 from conversation_members where conversation_id = new.conversation_id and user_id = bot) then
      return new;
    end if;
  end if;
  perform net.http_post(
    url := 'https://tuiryqlxtysldizgnpzq.supabase.co/functions/v1/papote-bot',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-bot-secret', 'REMPLACE-PAR-TON-MOT-SECRET'),
    body := jsonb_build_object('table', tg_table_name, 'record', to_jsonb(new))
  );
  return new;
end;
$$;

drop trigger if exists bot_on_message on public.messages;
create trigger bot_on_message after insert on public.messages
  for each row execute function public.notify_bot();

drop trigger if exists bot_on_member on public.conversation_members;
create trigger bot_on_member after insert on public.conversation_members
  for each row execute function public.notify_bot();
