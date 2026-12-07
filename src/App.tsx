    })
    return { items: ranked.map(item => item.entry.article), total: ranked.length, error: '' }
  }, [mode, prepared, query, articles])

  const alphabetical = useMemo(() => [...articles].sort((a, b) =>
    collator.compare(a.headword, b.headword) || a.id - b.id
  ), [articles])

  const openAround = (article: Article) => {
    const index = alphabetical.findIndex(item => item.id === article.id)
    setBrowseStart(Math.max(0, Math.min(alphabetical.length - browsePageSize, index - Math.floor(browsePageSize / 2))))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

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
  const changePage = (direction: -1 | 1) => {
    if (browsing) setBrowseStart(Math.max(0, Math.min(alphabetical.length - browsePageSize, (browseStart ?? 0) + direction * browsePageSize)))
    else setSearchPage(page => Math.max(0, Math.min(pageCount - 1, page + direction)))
    window.scrollTo({ top: 0, behavior: 'smooth' })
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
          onChange={event => { setQuery(event.target.value); setBrowseStart(null) }} placeholder="Введите запрос" autoComplete="off" />
        <button className="button primary-button" type="submit">Найти</button>
      </div>
      <div className="keyboard" aria-label="Специальные символы">
        <span>Спецсимволы</span>
        {['ӄ', 'ӈ', '’'].map(letter => <button key={letter} type="button" onClick={() => addLetter(letter)}>{letter}</button>)}
      </div>
      <fieldset className="mode-switcher">
        <legend>Режим поиска</legend>
        {([['headword', 'По заголовку'], ['translation', 'По переводу'], ['regex', 'Регулярное выражение']] as [Mode, string][]).map(([value, label]) => <label key={value}>
          <input type="radio" name="search-mode" checked={mode === value} onChange={() => { setMode(value); setBrowseStart(null) }} /><span>{label}</span>
        </label>)}
      </fieldset>
      <p className="hint">{mode === 'headword'
        ? 'Поиск учитывает фонетические и графические варианты.'
        : mode === 'translation'
          ? 'Поиск по русским определениям без учёта ударения; ё и е считаются одинаковыми.'
          : 'Регулярное выражение ищет точное совпадение; учитываются только варианты апострофа.'}</p>
    </form>
    <div className="results-heading" aria-live="polite">
      <p>{browsing
        ? `Алфавитный список · ${alphabetical.length} словарных статей`
        : loadError || search.error || (!articles.length ? 'Загружаем словарь…' : query
          ? search.total ? `Найдено: ${search.total} · показано ${pageItems.length}` : 'Ничего не найдено'
          : 'Введите запрос, чтобы начать поиск')}</p>
      {browsing && <button className="text-link-button" type="button" onClick={() => setBrowseStart(null)}>Вернуться к поиску</button>}
    </div>
    <div className="dictionary-results">
      {pageItems.map(article => <article className="dictionary-entry" key={article.id}>
        <h2>{browsing ? article.headword : <button className="headword-link" type="button" onClick={() => openAround(article)}>{article.headword}</button>}</h2>
        <p>{article.definition}</p>
      </article>)}
    </div>
    {pageCount > 1 && <nav className="pagination" aria-label="Страницы словаря">
      <button className="page-arrow" type="button" onClick={() => changePage(-1)} disabled={currentPage === 0} aria-label="Предыдущая страница">←</button>
      <span>{currentPage + 1} / {pageCount}</span>
      <button className="page-arrow" type="button" onClick={() => changePage(1)} disabled={currentPage >= pageCount - 1} aria-label="Следующая страница">→</button>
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
        <button className="icon-button" type="button" aria-label="Открыть меню" onClick={() => { setCollapsed(false); setMenuOpen(true) }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <a className="brand" href="#home"><img src={`${import.meta.env.BASE_URL}assets/koryaklang-logo.png`} alt="" /><span>KoryakLang</span></a>
      </header>
      <main>{route === 'home' ? <HomePage /> : route === 'dictionary' ? <DictionaryPage /> : <EmptyPage />}</main>
    </div>
  </div>
}
