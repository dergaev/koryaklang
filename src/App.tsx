import { useEffect, useMemo, useRef, useState } from 'react'

type Route = 'home' | 'dictionary' | 'transliterator' | 'corpus'
type Mode = 'headword' | 'translation' | 'regex'
type Article = { id: number; headword: string; definition: string }

const routes: { id: Route; label: string }[] = [
  { id: 'home', label: 'главная' },
  { id: 'dictionary', label: 'словарь' },
  { id: 'transliterator', label: 'транслитератор' },
  { id: 'corpus', label: 'корпус' },
]

// Поисковая нормализация корякских заголовков. Сами словарные записи
// не меняются: преобразования используются только для поиска и сортировки.
const collator = new Intl.Collator('ru', { sensitivity: 'base' })
const apostropheVariants = /[’‘ʼʻʹ＇′´`]/g

function replaceApostropheVariants(value: string) {
  return value.replace(apostropheVariants, "'")
}

function canonicalizeApostrophes(value: string) {
  return replaceApostropheVariants(value.normalize('NFC')).toLocaleLowerCase('ru')
}

function normalizeHeadword(value: string) {
  return canonicalizeApostrophes(value)
    .replace(/ӄ/g, 'к')
    .replace(/ӈ/g, 'н')
    .replace(/нь/g, 'н')
    .replace(/[еэы]/g, 'е')
    .replace(/в'/g, 'в')
    .replace(/ль/g, 'л')
    .replace(/г'/g, 'г')
    .trim()
}

function normalizeRussian(value: string) {
  return value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .trim()
}

// Основной текст и скобочные пояснения нормализуются отдельно:
// пояснения участвуют в поиске, но обычно имеют меньший приоритет.
function normalizeTranslation(value: string) {
  return normalizeRussian(value
    .replace(/(?:^|\s)\d+[.)]\s*/g, ' ')
    .replace(/[—–-]/g, ' '))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitTranslationParts(value: string) {
  const parenthetical: string[] = []
  const main = value.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, match => {
    parenthetical.push(match.slice(1, -1))
    return ' '
  })
  return {
    main: normalizeTranslation(main),
    parenthetical: normalizeTranslation(parenthetical.join(' ')),
  }
}

function scoreTranslation(entry: string, queryWords: string[]) {
  const words = entry.split(/\s+/).filter(Boolean)
  const bestMatches = queryWords.map(queryWord => {
    let best = { prefixPenalty: 1, distance: Number.POSITIVE_INFINITY, lengthDifference: Number.POSITIVE_INFINITY, position: Number.POSITIVE_INFINITY }
    words.forEach((word, position) => {
      const candidate = {
        prefixPenalty: word.startsWith(queryWord) ? 0 : 1,
        distance: levenshteinDistance(queryWord, word),
        lengthDifference: Math.abs(queryWord.length - word.length),
        position,
      }
      if (candidate.prefixPenalty < best.prefixPenalty ||
        (candidate.prefixPenalty === best.prefixPenalty && candidate.distance < best.distance) ||
        (candidate.prefixPenalty === best.prefixPenalty && candidate.distance === best.distance && candidate.lengthDifference < best.lengthDifference) ||
        (candidate.prefixPenalty === best.prefixPenalty && candidate.distance === best.distance && candidate.lengthDifference === best.lengthDifference && candidate.position < best.position)) {
        best = candidate
      }
    })
    return best
  })
  const maxAllowedDistance = queryWords.map(word => word.length <= 4 ? 2 : Math.max(2, Math.floor(word.length * 0.3)))
  if (bestMatches.some((match, index) => match.distance > maxAllowedDistance[index])) return null
  return [
    bestMatches.reduce((sum, match) => sum + match.prefixPenalty, 0),
    bestMatches.reduce((sum, match) => sum + match.distance, 0),
    Math.max(...bestMatches.map(match => match.distance)),
    bestMatches.reduce((sum, match) => sum + match.position, 0),
    bestMatches.reduce((sum, match) => sum + match.lengthDifference, 0),
  ]
}

function compareTranslationScores(left: number[], right: number[]) {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] - right[i]
  }
  return left.length - right.length
}

const VOWELS = /[аяэеиыуюоё]/g
const CONSONANTS = /[бвгджзйклмнпрстфхцчшщъь]/g
function stripVowels(value: string) { return value.replace(VOWELS, '') }
function soundPattern(value: string) { return value.replace(VOWELS, 'V').replace(CONSONANTS, 'C') }
function levenshteinDistance(left: string, right: string) {
  if (left === right) return 0
  if (!left.length) return right.length
  if (!right.length) return left.length
  if (left.length > right.length) [left, right] = [right, left]
  let previous = Array.from({ length: left.length + 1 }, (_, i) => i)
  let current = new Array<number>(left.length + 1)
  for (let row = 1; row <= right.length; row++) {
    current[0] = row
    for (let column = 1; column <= left.length; column++) {
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1,
        previous[column - 1] + (left[column - 1] === right[row - 1] ? 0 : 1))
    }
    ;[previous, current] = [current, previous]
  }
  return previous[left.length]
}
function makeSearchForms(value: string) { return [value] }
function minFormDistance(entry: string, query: string, prefixOnly: boolean) {
  return levenshteinDistance(prefixOnly ? entry.slice(0, query.length) : entry, query)
}

function HomePage() {
  return <>
    <section className="home-about" aria-labelledby="home-about-title">
      <figure className="home-photo">
        <img src={`${import.meta.env.BASE_URL}assets/photo_main_page.jpg`} alt="" />
        <h1 id="home-about-title">О проекте</h1>
        <figcaption>(с) В. И. Иохельсон</figcaption>
      </figure>
      <div className="intro">
        <p className="lead">KoryakLang — цифровой ресурс для изучения, сохранения и исследования корякского языка.</p>
        <p>Мы собираем словарные материалы, тексты на корякском языке и создаём инструменты для работы с ним. Проект создают студенты Школы Лингвистики НИУ ВШЭ и сотрудники Арктической лаборатории.</p>
      </div>
    </section>
    <section className="section-block" aria-labelledby="directions-title">
      <header className="section-heading"><h2 id="directions-title">Начните исследование</h2></header>
      <div className="feature-grid">
        <a className="feature-card accent-card" href="#dictionary">
          <h3>Словарь</h3><p>Поиск по корякским заголовкам и русским переводам.</p>
          <span className="card-action">Открыть словарь →</span>
        </a>
        <a className="feature-card" href="#transliterator">
          <h3>Транслитератор</h3><p>Инструмент для работы с разными системами записи корякского языка.</p>
          <span className="card-action">Открыть →</span>
        </a>
        <a className="feature-card" href="#corpus">
          <h3>Корпус</h3><p>Тексты на корякском языке и поиск по материалам.</p>
          <span className="card-action">Открыть →</span>
        </a>
      </div>
    </section>
  </>
}

function EmptyPage() {
  return <section className="placeholder">
    <img src={`${import.meta.env.BASE_URL}assets/raven.png`} alt="" />
    <p className="raven-caption">кар-кар</p>
    <h1>Кажется, тут пока ничего нет</h1>
    <a className="text-link" href="#home">На главную</a>
  </section>
}

function DictionaryPage() {
  const [articles, setArticles] = useState<Article[]>([])
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<Mode>('headword')
  const [loadError, setLoadError] = useState('')
  const [searchPage, setSearchPage] = useState(0)
  const [browseStart, setBrowseStart] = useState<number | null>(null)
  const [browseTargetId, setBrowseTargetId] = useState<number | null>(null)
  const [browseSelectedId, setBrowseSelectedId] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const searchPageSize = 60
  const browsePageSize = 200

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}assets/koryak-dictionary.json`)
      .then(response => { if (!response.ok) throw new Error('load'); return response.json() })
      .then((data: Article[]) => setArticles(Array.isArray(data) ? data : []))
      .catch(() => setLoadError('Не удалось загрузить словарные данные.'))
  }, [])

  useEffect(() => { setSearchPage(0) }, [query, mode])

  const prepared = useMemo(() => articles.map(article => {
    const normalized = normalizeHeadword(article.headword ?? '')
    return {
      article,
      normalized,
      consonants: stripVowels(normalized),
      pattern: soundPattern(normalized),
      translation: splitTranslationParts(article.definition ?? ''),
    }
  }), [articles])

  const search = useMemo(() => {
    const raw = query.trim()
    if (!raw) return { items: [] as Article[], total: 0, error: '' }

    if (mode === 'translation') {
      const needle = normalizeTranslation(raw)
      const queryWords = needle.split(/\s+/).filter(Boolean)
      if (!queryWords.length) return { items: [] as Article[], total: 0, error: '' }
      const matches = prepared.flatMap(entry => {
        const mainScore = scoreTranslation(entry.translation.main, queryWords)
        const parentheticalScore = scoreTranslation(entry.translation.parenthetical, queryWords)
        if (mainScore === null && parentheticalScore === null) return []

        // Сравниваем качество совпадения прежде, чем учитывать его источник:
        // сильное совпадение в скобках может обойти слабое совпадение в основном тексте.
        // При одинаковом качестве основной текст получает преимущество.
        const useParenthetical = mainScore === null || (parentheticalScore !== null &&
          compareTranslationScores(parentheticalScore, mainScore) < 0)
        const score = useParenthetical ? parentheticalScore! : mainScore!
        return [{ entry, score, sourcePenalty: useParenthetical ? 1 : 0 }]
      })
      matches.sort((a, b) => {
        const scoreDifference = compareTranslationScores(a.score, b.score)
        if (scoreDifference !== 0) return scoreDifference
        if (a.sourcePenalty !== b.sourcePenalty) return a.sourcePenalty - b.sourcePenalty
        return collator.compare(a.entry.article.headword, b.entry.article.headword)
      })
      return { items: matches.map(item => item.entry.article), total: matches.length, error: '' }
    }

    if (mode === 'regex') {
      let expression: RegExp
      try { expression = new RegExp(replaceApostropheVariants(raw), 'u') }
      catch { return { items: [] as Article[], total: 0, error: 'Некорректное регулярное выражение.' } }
      const matches = articles.filter(article => expression.test(replaceApostropheVariants(article.headword)))
      matches.sort((a, b) => collator.compare(a.headword, b.headword))
      return { items: matches, total: matches.length, error: '' }
    }

    const needle = normalizeHeadword(raw)
    const queryConsonants = stripVowels(needle)
    const queryPattern = soundPattern(needle)
    const candidates = prepared.filter(entry => queryConsonants
      ? entry.consonants.includes(queryConsonants)
      : entry.normalized.includes(needle))
    const ranked = candidates.map(entry => ({ entry, score: [
      entry.normalized === needle ? 0 : 1,
      entry.normalized.startsWith(needle) ? 0 : 1,
      entry.consonants.startsWith(queryConsonants) ? 0 : 1,
      entry.pattern.startsWith(queryPattern) ? 0 : 1,
      minFormDistance(entry.normalized, needle, true),
      minFormDistance(entry.normalized, needle, false),
      Math.abs(entry.normalized.length - needle.length),
      entry.normalized.length,
    ] }))
    ranked.sort((a, b) => {
      for (let i = 0; i < a.score.length; i++) if (a.score[i] !== b.score[i]) return a.score[i] - b.score[i]
      return collator.compare(a.entry.article.headword, b.entry.article.headword)
    })
    return { items: ranked.map(item => item.entry.article), total: ranked.length, error: '' }
  }, [mode, prepared, query, articles])

  const alphabetical = useMemo(() => [...articles].sort((a, b) =>
    collator.compare(a.headword, b.headword) || a.id - b.id
  ), [articles])

  const openAround = (article: Article) => {
    const index = alphabetical.findIndex(item => item.id === article.id)
    setBrowseStart(Math.max(0, Math.min(alphabetical.length - browsePageSize, index - Math.floor(browsePageSize / 2))))
    setBrowseTargetId(article.id)
    setBrowseSelectedId(article.id)
  }

  // [ref]...[/ref] в словарных определениях обозначает отсылку к другой статье.
  const findReferenceTarget = (word: string) => {
    const clean = (value: string) => normalizeHeadword(value).replace(/[^\p{L}\p{N}']/gu, '')
    const reference = clean(word)
    return articles.find(item => clean(item.headword) === reference)
      ?? articles.find(item => clean(item.headword).endsWith(reference))
  }

  const renderDefinition = (definition: string) =>
    replaceApostropheVariants(definition)
      .replace(/\s+([,;)!])/g, '$1')
      .split(/(\[ref\][\s\S]*?\[\/ref\])/gi)
      .map((part, index) => {
        const match = part.match(/^\[ref\]([\s\S]*?)\[\/ref\]$/i)
        if (!match) return part
        const word = match[1]
        const target = findReferenceTarget(word.trim())
        return target
          ? <button key={index} type="button" className="dictionary-ref-link" onClick={() => openAround(target)}>{word}</button>
          : <span key={index}>{word}</span>
      })

  const addLetter = (letter: string) => {
    const input = inputRef.current
    if (!input) return
    const start = input.selectionStart ?? query.length
    const end = input.selectionEnd ?? query.length
    setQuery(query.slice(0, start) + letter + query.slice(end))
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + letter.length, start + letter.length) })
  }

  const browsing = browseStart !== null
  const pageItems = browsing
    ? alphabetical.slice(browseStart, browseStart + browsePageSize)
    : search.items.slice(searchPage * searchPageSize, (searchPage + 1) * searchPageSize)
  const pageCount = browsing
    ? Math.ceil(alphabetical.length / browsePageSize)
    : Math.ceil(search.total / searchPageSize)
  const currentPage = browsing ? Math.floor((browseStart ?? 0) / browsePageSize) : searchPage
  useEffect(() => {
    if (!browsing || browseTargetId === null) return
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`dictionary-entry-${browseTargetId}`)
      if (target) {
        const top = target.getBoundingClientRect().top + window.scrollY
          - (window.innerHeight - target.offsetHeight) / 2
        window.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
      }
      setBrowseTargetId(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [browsing, browseStart, browseTargetId, pageItems.length])

  // При возврате из полного словаря показываем верх страницы с поиском.
  useEffect(() => {
    if (!browsing) window.scrollTo({ top: 0, behavior: 'auto' })
  }, [browsing])

  const changePage = (direction: -1 | 1) => {
    if (browsing) { setBrowseStart(Math.max(0, Math.min(alphabetical.length - browsePageSize, (browseStart ?? 0) + direction * browsePageSize))); setBrowseTargetId(null); setBrowseSelectedId(null) }
    else setSearchPage(page => Math.max(0, Math.min(pageCount - 1, page + direction)))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return <section className={`tool-page dictionary-page ${browsing ? 'dictionary-browsing' : ''}`}>
    {!browsing && <>
    <header className="page-heading">
      <h1>Словарь</h1>
      <p>Ищите по корякскому заголовку или русскому переводу. В русском поиске ударение не учитывается; в корякском поиске учитываются близкие по звучанию варианты.</p>
    </header>
    <form className="search-panel" role="search" onSubmit={event => event.preventDefault()}>
      <label htmlFor="dictionary-search">Поисковый запрос</label>
      <div className="search-row">
        <input ref={inputRef} id="dictionary-search" type="search" value={query}
          onChange={event => { setQuery(event.target.value); setBrowseStart(null); setBrowseTargetId(null) }} placeholder="Введите запрос" autoComplete="off" />
        <button className="button primary-button" type="submit">Найти</button>
      </div>
      <div className="keyboard" aria-label="Специальные символы">
        <span>Спецсимволы</span>
        {['ӄ', 'ӈ', "'"].map(letter => <button key={letter} type="button" onClick={() => addLetter(letter)}>{letter}</button>)}
      </div>
      <fieldset className="mode-switcher">
        <legend>Режим поиска</legend>
        {([['headword', 'По заголовку'], ['translation', 'По переводу'], ['regex', 'Регулярное выражение']] as [Mode, string][]).map(([value, label]) => <label key={value}>
          <input type="radio" name="search-mode" checked={mode === value} onChange={() => { setMode(value); setBrowseStart(null); setBrowseTargetId(null) }} /><span>{label}</span>
        </label>)}
      </fieldset>
      <p className="hint">{mode === 'headword'
        ? 'Поиск учитывает фонетические и графические варианты.'
        : mode === 'translation'
          ? 'Поиск учитывает близость написания слов; ударение и пояснения в скобках не учитываются.'
          : 'Регулярное выражение ищет точное совпадение; учитываются только варианты апострофа.'}</p>
    </form>
    <div className="results-heading" aria-live="polite">
      <p>{loadError || search.error || (!articles.length ? 'Загружаем словарь…' : query
        ? search.total ? `Найдено: ${search.total} · показано ${pageItems.length}` : 'Ничего не найдено'
        : 'Введите запрос, чтобы начать поиск')}</p>
    </div>
    </>}
    {browsing && <button className="icon-button dictionary-back-button" type="button" onClick={() => { setBrowseStart(null); setBrowseTargetId(null); setBrowseSelectedId(null) }} aria-label="Назад к поиску" title="Назад к поиску">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      <span>назад</span>
    </button>}
    <div className="dictionary-results">
      {pageItems.map(article => <article className={`dictionary-entry${browsing && browseSelectedId === article.id ? ' is-selected' : ''}`} id={`dictionary-entry-${article.id}`} key={article.id}>
        <h2>{browsing
          ? replaceApostropheVariants(article.headword)
          : <button className="headword-link" type="button" onClick={() => openAround(article)}>{replaceApostropheVariants(article.headword)}</button>}</h2>
        <p>{renderDefinition(article.definition ?? '')}</p>
      </article>)}
    </div>
    {pageCount > 1 && <nav className="pagination" aria-label="Страницы словаря">
      <button className="icon-button page-arrow" type="button" onClick={() => changePage(-1)} disabled={currentPage === 0} aria-label="Предыдущая страница">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      </button>
      <span>{currentPage + 1} / {pageCount}</span>
      <button className="icon-button page-arrow" type="button" onClick={() => changePage(1)} disabled={currentPage >= pageCount - 1} aria-label="Следующая страница">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>
    </nav>}
  </section>
}

function getRoute(): Route {
  const hash = window.location.hash.slice(1)
  return hash === 'dictionary' || hash === 'transliterator' || hash === 'corpus' ? hash : 'home'
}

export default function App() {
  const [route, setRoute] = useState<Route>(getRoute)
  const [menuOpen, setMenuOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    const onHashChange = () => { setRoute(getRoute()); setMenuOpen(false); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => { document.title = `KoryakLang | ${routes.find(item => item.id === route)?.label}` }, [route])

  return <div className={`app-shell ${menuOpen ? 'menu-open' : ''} ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <button className="scrim" type="button" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)} />
    <aside className="sidebar" aria-label="Основная навигация">
      <div className="sidebar-top">
        <a className="brand" href="#home"><img src={`${import.meta.env.BASE_URL}assets/koryaklang-logo.png`} alt="" /><span>KoryakLang</span></a>
        <button className="icon-button collapse-button" type="button" aria-label="Свернуть меню" onClick={() => setCollapsed(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
        </button>
        <button className="icon-button mobile-close" type="button" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <nav className="nav-list">
        {routes.map(item => <a key={item.id} href={`#${item.id}`} className={route === item.id ? 'active' : ''} aria-current={route === item.id ? 'page' : undefined}>{item.label}</a>)}
      </nav>
      <div className="sidebar-footer"><p>Иван Дергаев</p><a href="mailto:iadergaev@gmail.com">iadergaev@gmail.com</a></div>
    </aside>
    <div className="page">
      <header className="mobile-header">
        <button className="icon-button" type="button" aria-label="Открыть меню" onClick={() => {
          if (window.matchMedia('(max-width: 760px)').matches) {
            setCollapsed(false)
            setMenuOpen(true)
          } else {
            setCollapsed(value => !value)
          }
        }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <a className="brand" href="#home"><img src={`${import.meta.env.BASE_URL}assets/koryaklang-logo.png`} alt="" /><span>KoryakLang</span></a>
      </header>
      <main>{route === 'home' ? <HomePage /> : route === 'dictionary' ? <DictionaryPage /> : <EmptyPage />}</main>
    </div>
  </div>
}
