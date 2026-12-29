import { type FormEvent, useState } from 'react'
import { dropSecondTap, Header, Unread } from '../App'
import { addFood, changeFood, type Food, restoreFood, savedFoods } from './foods'
import './low.css'

type Deleted = { food: Food; index: number }
type Screen =
  | { at: 'list'; status?: string; deleted?: Deleted }
  | { at: 'add' }
  | { at: 'change'; index: number; food: Food }

export function Low({ back }: { back: () => void }) {
  const [foods, setFoods] = useState(savedFoods)
  const [screen, setScreen] = useState<Screen>({ at: 'list' })
  const list = () => setScreen({ at: 'list' })
  const done = (next: Food[], status: string, deleted?: Deleted) => {
    setFoods(next)
    setScreen({ at: 'list', status, deleted })
  }

  if (screen.at === 'add') return <Edit back={list} save={(food) => done(addFood(food), 'Saved')} />
  if (screen.at === 'change') {
    const { index, food } = screen
    return (
      <Edit
        food={food}
        back={list}
        save={(next) => done(changeFood(index, food, next), 'Saved')}
        remove={() => done(changeFood(index, food), 'Deleted', { food, index })}
      />
    )
  }

  const { status, deleted } = screen
  function undo({ food, index }: Deleted) {
    try {
      setFoods(restoreFood(index, food))
      list()
    } catch {
      setScreen({ at: 'list', status: 'Not saved', deleted })
    }
  }

  return (
    <main>
      <Header title="Low?" back={back} />
      {foods === null ? (
        <Unread what="foods" />
      ) : foods.length === 0 ? (
        <p>You can add your own foods here.</p>
      ) : (
        <ul aria-label="Quick foods">
          {foods.map((food, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two foods may be identical
            <li key={index}>
              <button
                type="button"
                className="card food"
                onClick={(event) => {
                  dropSecondTap(event)
                  setScreen({ at: 'change', index, food })
                }}
              >
                <span className="what">
                  <span>{food.name}</span>
                  {food.carbs != null && (
                    <span className="about">
                      <span className="figure">{food.carbs}</span> g carbs
                    </span>
                  )}
                  {food.note && <span className="about muted">{food.note}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="bottom undo">
        <p role="status">{status}</p>
        {deleted && (
          <button
            type="button"
            onClick={(event) => {
              dropSecondTap(event)
              undo(deleted)
            }}
          >
            Undo
          </button>
        )}
      </div>
      <button type="button" className="primary" onClick={() => setScreen({ at: 'add' })}>
        Add a food
      </button>
    </main>
  )
}

// Adds a food, or with `remove` changes one. Both throw when nothing was stored; the screen then
// stays as typed.
function Edit(props: { food?: Food; back: () => void; save: (food: Food) => void; remove?: () => void }) {
  const { food, back, save, remove } = props
  const [status, setStatus] = useState('')

  function store(write: () => void) {
    try {
      write()
    } catch {
      setStatus('Not saved')
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const typed = new FormData(event.currentTarget)
    const text = (field: string) => String(typed.get(field) ?? '').trim()
    // Number('') is 0, so an empty carbs box stays unknown.
    const carbs = text('carbs')
    store(() => save({ name: text('name'), carbs: carbs ? Number(carbs) : null, note: text('note') }))
  }

  return (
    <main>
      <Header title={food ? 'Change this food' : 'Add a food'} back={back} />
      <form className="fields" onSubmit={submit} onInput={() => setStatus('')}>
        <label>
          Name
          {/* The pattern turns away a name of only spaces. */}
          <input name="name" autoComplete="off" required pattern=".*\S.*" defaultValue={food?.name} />
        </label>
        <label>
          Carbs (g)
          <input
            name="carbs"
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            placeholder="Optional"
            defaultValue={food?.carbs ?? ''}
          />
        </label>
        <label>
          Note
          <input
            name="note"
            autoComplete="off"
            placeholder="Optional, such as where it is kept"
            defaultValue={food?.note}
          />
        </label>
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
