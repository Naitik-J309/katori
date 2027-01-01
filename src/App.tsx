import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { DishList } from './find/DishList'
import { FindDish, useAskBeforeLeaving } from './find/FindDish'
import { type Dish, mealOf } from './find/foods'
import { sample } from './find/sample-foods'
import { inBrowserTab } from './install'
import { Low } from './low/Low'
import {
  addMeal,
  changeMeal,
  type Meal,
  restoreMeal,
  savedMeals,
  shownNumber,
  today,
  usualMeals,
} from './meals'
import { Settings } from './settings/Settings'
import { SugarLine, useSugar } from './sugar/sugar'
import { useUpdate } from './update'

// A meal about to be saved. `last` is the date of the meal being repeated; `dish` marks one
// from Find a dish, whose carbs she may still change. `date` is set only for a past meal.
type Draft = Pick<Meal, 'name' | 'carbs' | 'calories' | 'note'> & {
  last?: string
  dish?: boolean
  date?: string
  dishes?: Dish[] // a meal of several dishes, until it is saved
}
type Deleted = { meal: Meal; index: number }

// Delete, Undo and a tap on a card redraw the screen, so a double tap's second tap would land on
// whatever is there next. For half a second a tap on the same spot is dropped, until she taps
// somewhere else.
export function dropSecondTap(first: { clientX: number; clientY: number }) {
  const { clientX, clientY } = first
  const drop = (next: MouseEvent) => {
    if (Math.hypot(next.clientX - clientX, next.clientY - clientY) > 44) {
      window.removeEventListener('click', drop, true)
      return
    }
    next.preventDefault()
    next.stopPropagation()
  }
  window.addEventListener('click', drop, true)
  setTimeout(() => window.removeEventListener('click', drop, true), 500)
}

// ponytail: screens are plain state, so the browser's back button leaves the app; use the
// History API if that gets in the way.
type Screen =
  | { at: 'home'; status?: string }
  | { at: 'add'; typed?: string }
  | { at: 'find'; dishes?: Dish[] }
  | { at: 'low' }
  | { at: 'save'; draft: Draft }
  | { at: 'past'; status?: string; deleted?: Deleted }
  | { at: 'change'; index: number; meal: Meal }
  | { at: 'settings' }

export function App() {
  const [meals, setMeals] = useState(savedMeals)
  const [screen, setScreen] = useState<Screen>({ at: 'home' })
  // Offered on home only, so loading it can never lose a meal she is adding or changing.
  const update = useUpdate()
  // Kept here, so that once closed it stays closed until the page is loaded again.
  const [addLine, setAddLine] = useState(inBrowserTab)
  // Drawn at once, inside the tap, so that the iPhone lets the number box open the keyboard.
  const go = (next: Screen) => flushSync(() => setScreen(next))
  const home = () => go({ at: 'home' })

  if (screen.at === 'low') return <Low back={home} />
  if (screen.at === 'add') return <Add typed={screen.typed} back={home} go={go} />
  if (screen.at === 'find') {
    // Made-up dishes: the repo is public, so it holds no real food data.
    return (
      <FindDish
        list={sample}
        dishes={screen.dishes}
        back={() => go({ at: 'add' })}
        onDishes={(dishes) => go({ at: 'save', draft: { ...mealOf(dishes), dish: true, dishes } })}
        onPick={(found) => go({ at: 'save', draft: { ...found, dish: true } })}
      />
    )
  }
  if (screen.at === 'save') {
    const { draft } = screen
    return (
      <Save
        draft={draft}
        back={(dishes) => {
          if (draft.last) home()
          else go(draft.dish ? { at: 'find', dishes } : { at: 'add', typed: String(draft.carbs) })
        }}
        save={(meal) => {
          setMeals(addMeal(meal))
          go({ at: 'home', status: 'Saved' })
        }}
      />
    )
  }
  if (screen.at === 'past') {
    const { deleted } = screen
    const undo = () => {
      if (!deleted) return
      try {
        setMeals(restoreMeal(deleted.index, deleted.meal))
        go({ at: 'past' })
      } catch {
        go({ at: 'past', status: 'Not saved', deleted })
      }
    }
    return <Past meals={meals} status={screen.status} undo={deleted && undo} back={home} go={go} />
  }
  if (screen.at === 'change') {
    const { index, meal } = screen
    const past = () => go({ at: 'past' })
    return (
      <Save
        draft={meal}
        back={past}
        sugar={meal.sugar}
        save={(next, said = 'Saved') => {
          setMeals(changeMeal(index, meal, next))
          go({ at: 'past', status: said })
        }}
        remove={() => {
          setMeals(changeMeal(index, meal))
          go({ at: 'past', status: 'Deleted', deleted: { meal, index } })
        }}
      />
    )
  }
  if (screen.at === 'settings') {
    const deleted = () => {
      setMeals(savedMeals())
      go({ at: 'home', status: 'Deleted' })
    }
    return <Settings meals={meals} back={home} deleted={deleted} />
  }
  const closeAddLine = addLine ? () => setAddLine(false) : undefined
  return <Home meals={meals} status={screen.status} update={update} closeAddLine={closeAddLine} go={go} />
}

function Home(props: {
  meals: Meal[] | null
  status?: string
  update?: () => void
  closeAddLine?: () => void
  go: (next: Screen) => void
}) {
  const { meals, status, update, closeAddLine, go } = props
  const usual = usualMeals(meals ?? [], today())
  return (
    <main>
      <nav>
        <button type="button" className="plain" onClick={() => go({ at: 'past' })}>
          Past meals
        </button>
        <button type="button" className="plain" onClick={() => go({ at: 'settings' })}>
          Settings
        </button>
      </nav>
      {closeAddLine && (
        <div className="notice">
          <p className="muted">
            Add Katori to your Home Screen before saving meals: Safari and the app keep them separately.
          </p>
          <button type="button" className="plain" aria-label="Close" onClick={closeAddLine}>
            ✕
          </button>
        </div>
      )}
      <h1>Usual meals</h1>
      {meals === null ? (
        <Unread what="meals" />
      ) : meals.length === 0 ? (
        <Empty />
      ) : usual.length === 0 ? (
        <p className="muted">Nothing saved in the last 14 days.</p>
      ) : (
        <ul aria-label="Usual meals">
          {usual.map((meal) => (
            <li key={JSON.stringify(meal)}>
              <button
                type="button"
                className="card"
                onClick={(event) => {
                  dropSecondTap(event)
                  go({ at: 'save', draft: { ...meal, last: meal.date } })
                }}
              >
                <span className="photo">
                  <Bowl className="icon" />
                </span>
                <What meal={meal} />
                <span className="muted" aria-hidden="true">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status">{status}</p>
      {update && (
        <div className="bottom notice">
          <p>A new version is ready</p>
          <button type="button" onClick={update}>
            Update
          </button>
        </div>
      )}
      <div className={update ? 'dock' : 'bottom dock'}>
        <button type="button" className="primary" onClick={() => go({ at: 'add' })}>
          <Icon className="icon" path="M12 5v14M5 12h14" />
          Add a meal
        </button>
        <button type="button" className="low-open" onClick={() => go({ at: 'low' })}>
          Low?
        </button>
      </div>
    </main>
  )
}

function Past(props: {
  meals: Meal[] | null
  status?: string
  undo?: () => void
  back: () => void
  go: (next: Screen) => void
}) {
  // By date; meals of one date stay newest saved first. `index` is the place in storage, which
  // tells two identical meals apart.
  const newest = (props.meals ?? [])
    .map((meal, index) => ({ meal, index }))
    .sort((a, b) => b.meal.date.localeCompare(a.meal.date))
  return (
    <main>
      <Header title="Past meals" back={props.back} />
      {props.meals === null ? (
        <Unread what="meals" />
      ) : newest.length === 0 ? (
        <Empty />
      ) : (
        <ul aria-label="Past meals">
          {newest.map(({ meal, index }) => (
            <li key={index}>
              <button
                type="button"
                className="card row"
                onClick={(event) => {
                  dropSecondTap(event)
                  props.go({ at: 'change', index, meal })
                }}
              >
                <What meal={meal}>
                  <SugarLine sugar={meal.sugar} />
                </What>
                <span className="muted">{meal.date}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="bottom undo">
        <p role="status">{props.status}</p>
        {props.undo && (
          <button
            type="button"
            onClick={(event) => {
              dropSecondTap(event)
              props.undo?.()
            }}
          >
            Undo
          </button>
        )}
      </div>
    </main>
  )
}

function What({ meal, children }: { meal: Meal; children?: ReactNode }) {
  return (
    <span className="what">
      <span>{meal.name || 'Unnamed meal'}</span>
      {meal.carbs == null ? (
        <span className="about muted">carbs {shownNumber(meal.carbs)}</span>
      ) : (
        <span className="about">
          <span className="muted">about</span> <span className="figure">{shownNumber(meal.carbs)}</span> g
          carbs
        </span>
      )}
      {children}
    </span>
  )
}

const Empty = () => (
  <div className="empty">
    <Bowl className="icon big" />
    <h2>No meals yet</h2>
    <p>Add a meal once. Next time, it is here.</p>
  </div>
)

// Said in place of the list, so damaged data never looks like a list she has not started.
export const Unread = ({ what }: { what: 'meals' | 'foods' }) => (
  <div className="empty">
    <h2>Saved {what} can't be read</h2>
    <p>Katori has left them as they are, so new {what} can't be saved.</p>
  </div>
)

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

// The source word Find a dish puts after "1 × bowl". It no longer holds once she changes the carbs.
const SOURCE_TAG = /×.*?, (Measured|Label|Estimate)\b|, (Measured|Label|Estimate)$/

// `note` without the source word that came with `from`, wherever it now sits. Her own words stay.
function withoutSource(note: string, from: string) {
  // A meal of several dishes has "name: note" for each, joined by "; ", and each its own source word.
  // The first of them may be one whose carbs she typed in.
  const parts = /^[^;]*: ([^;]*×|Carbs typed in;)/.test(from) ? from.split('; ') : [from]
  return parts.reduce((left, part) => {
    const found = part.match(SOURCE_TAG)
    const tag = found?.[1] ?? found?.[2]
    if (!tag) return left
    const word = `^\\s*${tag}\\s*(,\\s*|$)|,\\s*${tag}(?![\\p{L}\\p{N}])`
    return left.replace(new RegExp(word, 'u'), '')
  }, note)
}

// A box for words that shows all of them: it wraps, and grows to fit. The names and notes of several
// dishes are too long for one line, above all with large text.
function Words(props: { name: string; label: string; value: string; onChange: (text: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null)
  const fit = () => {
    const at = box.current
    if (!at) return
    at.style.height = 'auto'
    at.style.height = `${at.scrollHeight + at.offsetHeight - at.clientHeight}px`
  }
  useLayoutEffect(fit)
  // Turning the phone changes where the lines break.
  useEffect(() => {
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  })
  return (
    <textarea
      ref={box}
      name={props.name}
      // Without this, the text in the box would be read out as part of the label.
      aria-label={props.label}
      rows={1}
      autoComplete="off"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value.replace(/[\r\n]+/g, ' '))}
      // Enter saves, as in the one-line boxes.
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.currentTarget.form?.requestSubmit()
      }}
    />
  )
}

// Saves a new meal, or with `remove` changes a past one. Both throw when nothing was stored; the
// screen then stays as typed.
function Save(props: {
  draft: Draft
  back: (dishes?: Dish[]) => void
  save: (meal: Meal, said?: string) => void
  remove?: () => void
  sugar?: unknown
}) {
  const { back, save, remove } = props
  const [dishes, setDishes] = useState(props.draft.dishes)
  const draft = dishes ? { ...props.draft, ...mealOf(dishes) } : props.draft
  useAskBeforeLeaving(!!dishes)
  const [name, setName] = useState(draft.name)
  const [ownName, setOwnName] = useState(false)
  const [ownNote, setOwnNote] = useState(false)
  // Counts changes to the dishes, so the carbs box starts again from their new total.
  const [version, setVersion] = useState(0)
  // Shown on a past meal only; a new meal or a repeat never takes a reading.
  const reading = useSugar(props.sugar)
  const carbsBox = draft.dish || remove
  // A repeat is a new meal, so only a past meal being changed keeps its date.
  const date = (remove && draft.date) || today()
  const [note, setNote] = useState(draft.note)
  // Once only, so a later key in the carbs box never takes one of her own words.
  const [sourceDropped, setSourceDropped] = useState(false)
  const [status, setStatus] = useState('')
  const [calories, setCalories] = useState(String(draft.calories ?? ''))
  const [ownCalories, setOwnCalories] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const typed = new FormData(event.currentTarget)
    const text = (field: string) => String(typed.get(field) ?? '').trim()
    // Number('') is 0, so an empty calories box stays unknown.
    const carbs = text('carbs')
    const { sugar, unfinished, noNumber } = remove ? reading.read() : {}
    if (noNumber) return setStatus('Type the sugar number, or clear the time.')
    const meal = {
      ...(sugar !== undefined && { sugar }),
      name: text('name'),
      carbs: carbsBox ? (carbs ? Number(carbs) : null) : draft.carbs,
      calories: calories ? Number(calories) : null,
      note: text('note'),
      date: text('date') || date,
    }
    // A cleared Date box falls back to a stored date, which `max` below never sees.
    if (meal.date > today()) return setStatus('Not saved')
    store(() => save(meal, unfinished ? 'Saved. The time was not finished.' : undefined))
  }

  // A number she typed for the meal was for the dishes as they were, so it goes when they change.
  function changeDishes(next: Dish[]) {
    if (!next.length) return back(next)
    const meal = mealOf(next)
    setDishes(next)
    if (!ownName) setName(meal.name)
    if (!ownNote) setNote(meal.note)
    setCalories(String(meal.calories ?? ''))
    setOwnCalories(false)
    setSourceDropped(false)
    setVersion(version + 1)
    setStatus('')
  }

  function changeName(text: string) {
    setName(text)
    setOwnName(true)
  }

  function changeNote(text: string) {
    setNote(text)
    setOwnNote(true)
  }

  function store(write: () => void) {
    try {
      write()
    } catch {
      setStatus('Not saved')
    }
  }

  return (
    <main>
      <Header title={remove ? 'Change this meal' : 'Save this meal'} back={() => back(dishes)} />
      {!carbsBox && (
        <p className="figure">
          {draft.carbs == null ? `Carbs ${shownNumber(draft.carbs)}` : `${shownNumber(draft.carbs)} g carbs`}
        </p>
      )}
      {draft.last && <p className="muted">{`Last saved ${draft.last}`}</p>}
      <form className="fields" onSubmit={submit} onInput={() => setStatus('')}>
        {dishes && (
          <DishList
            dishes={dishes}
            onRemove={(id, tap) => {
              dropSecondTap(tap)
              changeDishes(dishes.filter((d) => d.id !== id))
            }}
            onType={(id, typed) => changeDishes(dishes.map((d) => (d.id === id ? { ...d, typed } : d)))}
          />
        )}
        {carbsBox && (
          <label>
            Carbs (g)
            <input
              key={version}
              name="carbs"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              // Only a past meal whose carbs were never known may be saved without them.
              required={!!dishes || draft.carbs != null}
              placeholder={shownNumber(null)}
              defaultValue={draft.carbs ?? ''}
              onChange={() => {
                if (!sourceDropped) setNote(withoutSource(note, draft.note))
                setSourceDropped(true)
                // A new dish's calories no longer fit carbs she has changed.
                if (draft.dish && !ownCalories) setCalories('')
              }}
            />
          </label>
        )}
        {/* biome-ignore lint/a11y/noLabelWithoutControl: either branch below is its control */}
        <label>
          Name
          {dishes ? (
            <Words name="name" label="Name" value={name} onChange={changeName} />
          ) : (
            <input
              name="name"
              autoComplete="off"
              value={name}
              onChange={(event) => changeName(event.target.value)}
            />
          )}
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: either branch below is its control */}
        <label>
          Food notes
          {dishes ? (
            <Words name="note" label="Food notes" value={note} onChange={changeNote} />
          ) : (
            <input
              name="note"
              autoComplete="off"
              value={note}
              onChange={(event) => changeNote(event.target.value)}
            />
          )}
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
          <input
            name="date"
            type="date"
            max={today()}
            defaultValue={date}
            // Set again here: the screen may have been open since before midnight.
            onFocus={(event) => {
              event.currentTarget.max = today()
            }}
          />
        </label>
        {remove && reading.boxes}
        <p role="status">{status}</p>
        <button type="submit" className="primary bottom">
          Save
        </button>
        {remove && (
          <button
            type="button"
            onClick={(event) => {
              dropSecondTap(event)
              store(remove)
            }}
          >
            Delete
          </button>
        )}
      </form>
    </main>
  )
}

export function Header({ title, back }: { title: string; back: () => void }) {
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
