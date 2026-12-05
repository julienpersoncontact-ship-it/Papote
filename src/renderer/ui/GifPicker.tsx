import { useEffect, useRef, useState, type JSX } from 'react'
import { GIPHY_KEY } from '../config'
import { IS_WEB } from '../platform'

export interface PickedGif {
  url: string
  w: number
  h: number
  title: string
}

interface GiphyImage {
  url: string
  width: string
  height: string
}
interface GiphyGif {
  id: string
  title: string
  images: { fixed_width: GiphyImage; fixed_width_small?: GiphyImage }
}

// Trending is fetched once per session: a beta key allows only 100 calls an hour.
let trendingCache: GiphyGif[] | null = null

async function giphy(path: string, params: Record<string, string>): Promise<GiphyGif[]> {
  const q = new URLSearchParams({ api_key: GIPHY_KEY, limit: '24', rating: 'pg-13', ...params })
  const res = await fetch(`https://api.giphy.com/v1/gifs/${path}?${q}`)
  if (res.status === 429) throw new Error('Trop de recherches pour l’instant, réessaie dans quelques minutes.')
  if (!res.ok) throw new Error('GIPHY ne répond pas.')
  return ((await res.json()) as { data: GiphyGif[] }).data
}

const ratio = (i: GiphyImage): number => (Number(i.width) || 4) / (Number(i.height) || 3)

/** Range les GIF en colonnes (toujours dans la plus courte), sans les recadrer. */
function masonry(gifs: GiphyGif[], n: number): GiphyGif[][] {
  const cols: GiphyGif[][] = Array.from({ length: n }, () => [])
  const heights = new Array<number>(n).fill(0)
  for (const g of gifs) {
    const i = heights.indexOf(Math.min(...heights))
    cols[i].push(g)
    heights[i] += 1 / ratio(g.images.fixed_width_small ?? g.images.fixed_width)
  }
  return cols
}

export function GifPicker({ onPick }: { onPick(gif: PickedGif): void }): JSX.Element {
  const [query, setQuery] = useState('')
  const [gifs, setGifs] = useState<GiphyGif[]>(trendingCache ?? [])
  const [err, setErr] = useState<string>()
  const [loading, setLoading] = useState(false)
  const timer = useRef(0)

  useEffect(() => {
    if (!GIPHY_KEY) return
    window.clearTimeout(timer.current)
    const term = query.trim()
    if (!term && trendingCache) {
      setGifs(trendingCache)
      return
    }
    // Wait until the user stops typing before searching.
    timer.current = window.setTimeout(
      () => {
        setLoading(true)
        setErr(undefined)
        giphy(term ? 'search' : 'trending', term ? { q: term, lang: 'fr' } : {})
          .then((list) => {
            if (!term) trendingCache = list
            setGifs(list)
          })
          .catch((e: Error) => setErr(/fetch|network/i.test(e.message) ? 'Pas de connexion à GIPHY pour le moment.' : e.message))
          .finally(() => setLoading(false))
      },
      term ? 450 : 0
    )
    return () => window.clearTimeout(timer.current)
  }, [query])

  if (!GIPHY_KEY) {
    return <div className="gif-picker"><p className="muted">Les GIF ne sont pas encore activés (clé GIPHY manquante dans config.ts).</p></div>
  }

  return (
    <div className="gif-picker">
      <input className="gif-search" placeholder="Rechercher un GIF…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus={!IS_WEB} />
      <div className="gif-grid">
        {masonry(gifs, IS_WEB ? 2 : 3).map((col, i) => (
          <div className="gif-col" key={i}>
            {col.map((g) => {
              const preview = g.images.fixed_width_small ?? g.images.fixed_width
              return (
                <button
                  key={g.id}
                  className="gif-item"
                  title={g.title}
                  onClick={() =>
                    onPick({
                      url: g.images.fixed_width.url,
                      w: Number(g.images.fixed_width.width) || 200,
                      h: Number(g.images.fixed_width.height) || 150,
                      title: g.title || 'GIF'
                    })
                  }
                >
                  <img src={preview.url} alt={g.title} loading="lazy" style={{ aspectRatio: `${ratio(preview)}` }} />
                </button>
              )
            })}
          </div>
        ))}
        {!loading && !err && gifs.length === 0 && <p className="muted">Aucun GIF trouvé.</p>}
      </div>
      {err && <p className="error">{err}</p>}
      <div className="gif-credit">Powered by GIPHY</div>
    </div>
  )
}
