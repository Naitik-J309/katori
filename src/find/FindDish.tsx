import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import {
  amountOf,
  amountStep,
  type Food,
  type FoodList,
  type Found,
  formatCalories,
  formatCarbs,
  measureLabel,
  measuresFor,
  ownResult,
  searchFoods,
  sourceLines,
  toResult,
  totals,
} from './foods'
import { storedList } from './stored'
import './find.css'

function About({ food, children }: { food: Food; children?: ReactNode }) {
  return (
    <>
      {food.tag && <span className="find-tag">{food.tag}</span>}
      {children}
      {food.look.map((warning) => (
        <span key={warning} className="find-warning">
          Check: {warning}
        </span>
      ))}
    </>
  )
}

export function Results(props: {
  list: FoodList
  query: string
  onChoose: (food: Food) => void
  onOwn: () => void
}) {
  if (!props.query.trim()) return null
  const found = searchFoods(props.list.foods, props.query)
  return (
    <>
      {found.length ? (
        <ul className="find-list">
          {found.map((food) => (
            <li key={food.id}>
              <button type="button" className="find-card" onClick={() => props.onChoose(food)}>
                <strong>{food.name}</strong>
                <About food={food} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>No match.</p>
      )}
      <button type="button" className="find-main" onClick={props.onOwn}>
        Not here? Type the carbs yourself
      </button>
    </>
  )
}

export function DishView(props: {
  list: FoodList
  food: Food
  measureIndex: number
  amount: number
  onMeasure: (index: number) => void
  onAmount: (amount: number) => void
  onUse: (found: Found) => void
  onOwn: () => void
}) {
  const { food, amount } = props
  const measures = measuresFor(food)
  const measure = measures[props.measureIndex]
  const { carbs, calories } = totals(measure, amount)
  const found = toResult(food, measure, amount)
  const counted = measure && amountOf(measure.label, amount)
  return (
    <>
      <h1>{food.name}</h1>
      <div aria-live="polite">
        <p className="find-number">{formatCarbs(carbs)}</p>
        <p className="find-muted">carbs</p>
        <p className="find-muted">
          {calories === null ? `calories ${formatCalories(calories)}` : formatCalories(calories)}
        </p>
      </div>
      {measure && (
        <div className="find-stepper">
          <button type="button" aria-label="Less" onClick={() => props.onAmount(amountStep(amount, -1))}>
            −
          </button>
          <strong>{counted}</strong>
          <button type="button" aria-label="More" onClick={() => props.onAmount(amountStep(amount, 1))}>
            +
          </button>
        </div>
      )}
      <div className="find-measures">
        {measures.map((m, index) => (
          <button
            type="button"
            key={m.label}
            aria-pressed={index === props.measureIndex}
            onClick={() => props.onMeasure(index)}
          >
            {index === props.measureIndex && '✓ '}
            {measureLabel(m.label)}
          </button>
        ))}
      </div>
      <p className="find-about">
        <About food={food}>
          {sourceLines(props.list, food).map((line) => (
            <span key={line} className="find-muted">
              {line}
            </span>
          ))}
        </About>
      </p>
      {found ? (
        <button type="button" className="find-main" onClick={() => props.onUse(found)}>
          Next
        </button>
      ) : (
        <button type="button" className="find-main" onClick={props.onOwn}>
          Type the carbs yourself
        </button>
      )}
    </>
  )
}

function OwnView({ name: first, onUse }: { name: string; onUse: (found: Found) => void }) {
  const [name, setName] = useState(first)
  const [carbs, setCarbs] = useState('')
  const found = ownResult(name, carbs)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (found) onUse(found)
  }
  return (
    <form onSubmit={submit}>
      <h1>Type the carbs</h1>
      <label>
        Dish name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Carbs in grams
        <input inputMode="decimal" value={carbs} onChange={(e) => setCarbs(e.target.value)} />
      </label>
      {carbs && !found && <p className="find-warning">Enter a name and a number, 0 or more.</p>}
      <button type="submit" className="find-main" disabled={!found}>
        Next
      </button>
    </form>
  )
}

type Screen = { food: Food; measureIndex: number; amount: number } | { own: string } | null

/** Takes the food list, hands back what she chose. It does not save. */
export function FindDish(props: { list: FoodList; onPick: (found: Found) => void; back?: () => void }) {
  const { onPick, back } = props
  // The list kept on the phone, or the one handed in when none is kept. undefined until that is
  // known, so no dish is offered and then swapped out. null: a list is kept but cannot be read, and
  // the samples are not shown in its place.
  const [list, setList] = useState<FoodList | null | undefined>(
    'caches' in globalThis ? undefined : props.list,
  )
  useEffect(() => {
    storedList().then(
      (kept) => setList(kept ?? props.list),
      () => setList(null),
    )
  }, [props.list])
  const [query, setQuery] = useState('')
  const [screen, setScreen] = useState<Screen>(null)

  return (
    <div className="find">
      {(screen || back) && (
        <button
          type="button"
          className="find-back"
          aria-label="Back"
          onClick={() => (screen ? setScreen(null) : back?.())}
        >
          ‹
        </button>
      )}
      {screen === null && list === null && (
        <>
          <h1>Find a dish</h1>
          <p className="find-warning">Food list can’t be read.</p>
          <button type="button" className="find-main" onClick={() => setScreen({ own: '' })}>
            Type the carbs yourself
          </button>
        </>
      )}
      {screen === null && list !== null && (
        <>
          <h1>Find a dish</h1>
          <label>
            Dish name
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {list && (
            <>
              <Results
                list={list}
                query={query}
                onChoose={(food) => setScreen({ food, measureIndex: 0, amount: 1 })}
                onOwn={() => setScreen({ own: query.trim() })}
              />
              <h2>Where the numbers come from</h2>
              {Object.entries(list.credits).map(([id, line]) => (
                <p key={id} className="find-muted find-credit">
                  {line}
                </p>
              ))}
            </>
          )}
        </>
      )}
      {screen && 'food' in screen && list && (
        <DishView
          list={list}
          {...screen}
          onMeasure={(measureIndex) => setScreen({ ...screen, measureIndex, amount: 1 })}
          onAmount={(amount) => setScreen({ ...screen, amount })}
          onUse={onPick}
          onOwn={() => setScreen({ own: screen.food.name })}
        />
      )}
      {screen && 'own' in screen && <OwnView name={screen.own} onUse={onPick} />}
    </div>
  )
}
