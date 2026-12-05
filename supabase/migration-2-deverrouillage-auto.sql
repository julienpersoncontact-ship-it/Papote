-- Papote : déverrouillage automatique des appareils (à lancer une fois dans le SQL Editor).
alter table public.user_private add column if not exists auto_key text;
