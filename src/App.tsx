import { type FormEvent, useState } from 'react'
import { flushSync } from 'react-dom'
import { FindDish } from './find/FindDish'
import { sample } from './find/sample-foods'
import { addMeal, type Meal, savedMeals, shownNumber, today, usualMeals } from './meals'

// A meal about to be saved. `last` is the date of the meal being repeated; `dish` marks one
// from Find a dish, whose carbs she may still change.
type Draft = Pick<Meal, 'name' | 'carbs' | 'calories' | 'note'> & { last?: string; dish?: boolean }

// ponytail: screens are plain state, so the browser's back button leaves the app; use the
// History API if that gets in the way.
type Screen =
  | { at: 'home'; status?: string }
  | { at: 'add'; typed?: string }
  | { at: 'find' }
  | { at: 'save'; draft: Draft }
  | { at: 'soon'; title: string }

export function App() {
  const [meals, setMeals] = useState(savedMeals)
  const [screen, setScreen] = useState<Screen>({ at: 'home' })
  // Drawn at once, inside the tap, so that the iPhone lets the number box open the keyboard.
  const go = (next: Screen) => flushSync(() => setScreen(next))
  const home = () => go({ at: 'home' })

  if (screen.at === 'add') return <Add typed={screen.typed} back={home} go={go} />
  if (screen.at === 'find') {
    // Made-up dishes: the repo is public, so it holds no real food data.
    return (
      <FindDish
        list={sample}
        back={() => go({ at: 'add' })}
        onPick={(found) => go({ at: 'save', draft: { ...found, dish: true } })}
      />
    )
  }
  if (screen.at === 'save') {
    const { draft } = screen
    return (
      <Save
        draft={draft}
        back={
          draft.last
            ? home
            : () => go(draft.dish ? { at: 'find' } : { at: 'add', typed: String(draft.carbs) })
        }
        save={(meal) => {
          setMeals(addMeal(meal))
          go({ at: 'home', status: 'Saved' })
        }}
      />
    )
  }
  if (screen.at === 'soon') {
    return (
      <main>
        <Header title={screen.title} back={home} />
        <p>Coming next</p>
      </main>
    )
  }
  return <Home meals={meals} status={screen.status} go={go} />
}

function Home({ meals, status, go }: { meals: Meal[]; status?: string; go: (next: Screen) => void }) {
  const usual = usualMeals(meals, today())
  return (
    <main>
      <nav>
        {['Past meals', 'Settings'].map((title) => (
          <button key={title} type="button" className="plain" onClick={() => go({ at: 'soon', title })}>
            {title}
          </button>
        ))}
      </nav>
      <h1>Usual meals</h1>
      {meals.length === 0 ? (
        <div className="empty">
          <Bowl className="icon big" />
          <h2>No meals yet</h2>
          <p>Add a meal once. Next time, it is here.</p>
        </div>
      ) : usual.length === 0 ? (
        <p className="muted">Nothing saved in the last 14 days.</p>
      ) : (
        <ul aria-label="Usual meals">
          {usual.map((meal) => (
            <li key={JSON.stringify(meal)}>
              <button
                type="button"
                className="card"
                onClick={() => go({ at: 'save', draft: { ...meal, last: meal.date } })}
              >
                <span className="photo">
                  <Bowl className="icon" />
                </span>
                <span className="what">
                  <span>{meal.name || 'Unnamed meal'}</span>
                  {meal.carbs == null ? (
                    <span className="about muted">carbs {shownNumber(meal.carbs)}</span>
                  ) : (
                    <span className="about">
                      <span className="muted">about</span>{' '}
                      <span className="figure">{shownNumber(meal.carbs)}</span> g carbs
                    </span>
                  )}
                </span>
                <span className="muted" aria-hidden="true">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status">{status}</p>
      <button type="button" className="primary bottom" onClick={() => go({ at: 'add' })}>
        <Icon className="icon" path="M12 5v14M5 12h14" />
        Add a meal
      </button>
    </main>
  )
}

function Add(props: { typed?: string; back: () => void; go: (next: Screen) => void }) {
  const [carbs, setCarbs] = useState(props.typed ?? '')

  function next(event: FormEvent) {
    event.preventDefault()
    // Number('') is 0, so an empty box must never reach it.
    if (!carbs) return
    props.go({ at: 'save', draft: { name: '', carbs: Number(carbs), calories: null, note: '' } })
  }

  return (
    <main>
      <Header title="Add a meal" back={props.back} />
      <h2>If you know the carbs</h2>
      <form className="carbs" onSubmit={next}>
        <label className="box">
          <input
            aria-label="Carbs (g)"
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            // biome-ignore lint/a11y/noAutofocus: typing is the only thing to do here, and it saves a tap
            autoFocus
            value={carbs}
            onChange={(event) => setCarbs(event.target.value)}
          />
          <span aria-hidden="true">g carbs</span>
        </label>
        <button type="submit" className="next" disabled={!carbs}>
          Next
        </button>
      </form>
      <h2>If you don't</h2>
      <button type="button" onClick={() => props.go({ at: 'find' })}>
        Find a dish
      </button>
    </main>
  )
}

// `save` throws when the meal was not stored; the screen then stays as typed.
function Save({ draft, back, save }: { draft: Draft; back: () => void; save: (meal: Meal) => void }) {
  const [status, setStatus] = useState('')
  const [calories, setCalories] = useState(String(draft.calories ?? ''))
  const [ownCalories, setOwnCalories] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const typed = new FormData(event.currentTarget)
    const text = (field: string) => String(typed.get(field) ?? '').trim()
    // Number('') is 0, so an empty calories box stays unknown.
    const meal = {
      name: text('name'),
      carbs: draft.dish ? Number(text('carbs')) : draft.carbs,
      calories: calories ? Number(calories) : null,
      note: text('note'),
      date: text('date') || today(),
    }
    try {
      save(meal)
    } catch {
      setStatus('Not saved')
    }
  }

  return (
    <main>
      <Header title="Save this meal" back={back} />
      {!draft.dish && (
        <p className="figure">
          {draft.carbs == null ? `Carbs ${shownNumber(draft.carbs)}` : `${shownNumber(draft.carbs)} g carbs`}
        </p>
      )}
      {draft.last && <p className="muted">{`Last saved ${draft.last}`}</p>}
      <form className="fields" onSubmit={submit} onInput={() => setStatus('')}>
        {draft.dish && (
          <label>
            Carbs (g)
            <input
              name="carbs"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              required
              defaultValue={draft.carbs ?? ''}
              // The dish's calories no longer fit carbs she has changed.
              onChange={() => !ownCalories && setCalories('')}
            />
          </label>
        )}
        <label>
          Name
          <input name="name" autoComplete="off" defaultValue={draft.name} />
        </label>
        <label>
          Food notes
          <input name="note" autoComplete="off" defaultValue={draft.note} />
        </label>
        <label>
          Calories (kcal)
          <input
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            value={calories}
            onChange={(event) => {
              setCalories(event.target.value)
              setOwnCalories(true)
            }}
          />
        </label>
        <label>
          Date
          <input name="date" type="date" defaultValue={today()} />
        </label>
        <p role="status">{status}</p>
        <button type="submit" className="primary bottom">
          Save
        </button>
      </form>
    </main>
  )
}

function Header({ title, back }: { title: string; back: () => void }) {
  return (
    <header>
      <button type="button" className="plain back" aria-label="Back" onClick={back}>
        <Icon className="icon" path="M15 5l-7 7 7 7" />
      </button>
      <h1>{title}</h1>
    </header>
  )
}

function Icon({ path, className }: { path: string; className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  )
}

// Stands in for a photo until there are photos.
const Bowl = ({ className }: { className: string }) => (
  <Icon className={className} path="M3 8h18c0 5-3 10-7 10h-4c-4 0-7-5-7-10z" />
)
