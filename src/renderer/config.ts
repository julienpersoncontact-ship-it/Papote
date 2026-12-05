/**
 * Ton projet Supabase. Les deux valeurs se trouvent dans Supabase :
 * Project Settings > API (ou le bouton « Connect » en haut de la page du projet).
 *
 * La clé « publishable » (ou « anon ») est faite pour être dans une appli : elle ne donne accès
 * qu'à ce que les règles de la base autorisent. Ne mets JAMAIS ici la clé « secret » / « service_role ».
 */
export const SUPABASE_URL = 'https://tuiryqlxtysldizgnpzq.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_4DGGqqw82MzdhK8aUf7Nmg_D1iq1nhl'

export const isConfigured = (): boolean => !SUPABASE_URL.includes('TON-PROJET') && !SUPABASE_KEY.startsWith('COLLE-ICI')

/**
 * Clé GIPHY pour les GIF dans les conversations (developers.giphy.com → Create an API Key → API).
 * Comme la clé Supabase, elle est faite pour être dans une appli. Laisse vide pour désactiver les GIF.
 */
export const GIPHY_KEY = '4pmhIIkh10EzJXzKIIDIipBeFQJpBsad'
