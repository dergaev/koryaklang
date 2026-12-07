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
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}assets/koryak-dictionary.json`)
      .then(response => { if (!response.ok) throw new Error('load'); return response.json() })
      .then((data: Article[]) => setArticles(Array.isArray(data) ? data : []))
      .catch(() => setLoadError('Не удалось загрузить словарные данные.'))
  }, [])

  const prepared = useMemo(() => articles.map(article => {
    const normalized = normalizeHeadword(article.headword ?? '')
    return {
      article,
      normalized,
      consonants: stripVowels(normalized),
      pattern: soundPattern(normalized),
      translation: normalizeRussian(article.definition ?? ''),
    }
  }), [articles])

  const search = useMemo(() => {
    const raw = query.trim()
    if (!raw) return { items: [] as Article[], total: 0, error: '' }

    if (mode === 'translation') {
      const needle = normalizeRussian(raw)
    
      const matches = prepared
        .filter(entry => entry.translation.includes(needle))
        .map(entry => {
          const translation = entry.translation
          const words = translation.split(/[^\p{L}\p{N}]+/u)
    
          let relevance = 4
    
          if (translation === needle) {
            relevance = 0
          } else if (words.includes(needle)) {
            relevance = 1
          } else if (words.some(word => word.startsWith(needle))) {
            relevance = 2
          } else {
            relevance = 3
          }
    
          return { entry, relevance }
        })
    
      matches.sort((a, b) => {
        if (a.relevance !== b.relevance) {
          return a.relevance - b.relevance
        }
    
        return collator.compare(
          a.entry.article.headword,
          b.entry.article.headword
        )
      })
    
      return {
        items: matches.slice(0, 200).map(item => item.entry.article),
        total: matches.length,
        error: ''
      }
    }

    if (mode === 'regex') {
      let expression: RegExp
      // В режиме регулярных выражений не применяем фонетические соответствия,
      // замену букв, нормализацию регистра или другие преобразования.
      // Единственное исключение — разные Unicode-варианты апострофа.
      try { expression = new RegExp(replaceApostropheVariants(raw), 'u') }
      catch { return { items: [] as Article[], total: 0, error: 'Некорректное регулярное выражение.' } }
      const matches = articles.filter(article => expression.test(replaceApostropheVariants(article.headword)))
      matches.sort((a, b) => collator.compare(a.headword, b.headword))
      return { items: matches.slice(0, 200), total: matches.length, error: '' }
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
    return { items: ranked.slice(0, 60).map(item => item.entry.article), total: ranked.length, error: '' }
  }, [mode, prepared, query])

  const addLetter = (letter: string) => {
    const input = inputRef.current
    if (!input) return
    const start = input.selectionStart ?? query.length
    const end = input.selectionEnd ?? query.length
    setQuery(query.slice(0, start) + letter + query.slice(end))
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + letter.length, start + letter.length) })
  }

  return <section className="tool-page">
    <header className="page-heading">
      <h1>Словарь</h1>
      <p>Ищите по корякскому заголовку или русскому переводу. В русском поиске ударение не учитывается; в корякском поиске учитываются близкие по звучанию варианты. Источник: Т. А. Молл, <i>Корякско-русский словарь</i>, 1960.</p>
    </header>
    <form className="search-panel" role="search" onSubmit={event => event.preventDefault()}>
      <label htmlFor="dictionary-search">Поисковый запрос</label>
      <div className="search-row">
        <input ref={inputRef} id="dictionary-search" type="search" value={query}
          onChange={event => setQuery(event.target.value)} placeholder="Введите корякское слово или русский перевод" autoComplete="off" />
        <button className="button primary-button" type="submit">Найти</button>
      </div>
      <div className="keyboard" aria-label="Специальные символы">
        <span>Спецсимволы</span>
        {['ӄ', 'ӈ', '’'].map(letter => <button key={letter} type="button" onClick={() => addLetter(letter)}>{letter}</button>)}
      </div>
      <fieldset className="mode-switcher">
        <legend>Режим поиска</legend>
        {([['headword', 'По заголовку'], ['translation', 'По переводу'], ['regex', 'Регулярное выражение']] as [Mode, string][]).map(([value, label]) => <label key={value}>
          <input type="radio" name="search-mode" checked={mode === value} onChange={() => setMode(value)} /><span>{label}</span>
        </label>)}
      </fieldset>
      <p className="hint">{mode === 'headword'
        ? 'Поиск учитывает фонетические и графические варианты.'
        : mode === 'translation'
          ? 'Поиск по русским определениям без учёта ударения; ё и е считаются одинаковыми.'
          : 'Регулярное выражение ищет точное совпадение; учитываются только варианты апострофа.'}</p>
    </form>
    <div className="results-heading" aria-live="polite">
      <p>{loadError || search.error || (!articles.length ? 'Загружаем словарь…' : query
        ? search.total ? `Найдено: ${search.total}${search.total > search.items.length ? ` · показано ${search.items.length}` : ''}` : 'Ничего не найдено'
        : 'Введите запрос, чтобы начать поиск')}</p>
    </div>
    <div className="dictionary-results">
      {search.items.map(article => <article className="dictionary-entry" key={article.id}>
        <h2>{article.headword}</h2>
        <p>{article.definition}</p>
      </article>)}
    </div>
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
        <button className="icon-button" type="button" aria-label="Открыть меню" onClick={() => { setCollapsed(false); setMenuOpen(true) }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <a className="brand" href="#home"><img src={`${import.meta.env.BASE_URL}assets/koryaklang-logo.png`} alt="" /><span>KoryakLang</span></a>
      </header>
      <main>{route === 'home' ? <HomePage /> : route === 'dictionary' ? <DictionaryPage /> : <EmptyPage />}</main>
    </div>
  </div>
}
