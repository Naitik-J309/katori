import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { dropSecondTap } from '../App'
import { DishList } from './DishList'
import {
  amountOf,
  amountStep,
  type Dish,
  type Food,
  type FoodList,
  type Found,
  formatCalories,
  formatCarbs,
  mealOf,
  measureLabel,
  measuresFor,
  ownResult,
  type Picked,
  searchFoods,
  sourceLines,
  toDish,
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
  onAdd?: (dish: Picked) => void
  onOwn: () => void
}) {
  const { food, amount } = props
  const measures = measuresFor(food)
  const measure = measures[props.measureIndex]
  const { carbs, calories } = totals(measure, amount)
  const found = toResult(food, measure, amount)
  const dish = toDish(food, measure, amount)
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
        <button
          type="button"
          className="find-main"
          onClick={(event) => {
            dropSecondTap(event)
            props.onUse(found)
          }}
        >
          Next
        </button>
      ) : (
        <button type="button" className="find-main" onClick={props.onOwn}>
          Type the carbs yourself
        </button>
      )}
      {dish && props.onAdd && <Another onClick={() => props.onAdd?.(dish)} />}
    </>
  )
}

function Another({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="find-second"
      disabled={disabled}
      onClick={(event) => {
        dropSecondTap(event)
        onClick()
      }}
    >
      Add another dish
    </button>
  )
}

function OwnView(props: { name: string; onUse: (found: Found) => void; onAdd: (dish: Picked) => void }) {
  const { name: first, onUse } = props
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
      <Another disabled={!found} onClick={() => found && props.onAdd(found)} />
    </form>
  )
}

type Screen = { food: Food; measureIndex: number; amount: number } | { own: string } | { leave: true } | null

// Where the browser allows it, leaving the page with dishes not yet saved asks first.
export function useAskBeforeLeaving(on: boolean) {
  useEffect(() => {
    if (!on) return
    const ask = (event: Event) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [on])
}

/** Takes the food list, hands back what she chose. It does not save. */
export function FindDish(props: {
  list: FoodList
  onPick: (found: Found) => void
  // Several dishes: those added before, and where they go when she is done.
  dishes?: Dish[]
  onDishes?: (dishes: Dish[]) => void
  back?: () => void
}) {
  const { back } = props
  const [dishes, setDishes] = useState(props.dishes ?? [])
  useAskBeforeLeaving(dishes.length > 0)
  const withDish = (dish: Picked) => [...dishes, { ...dish, id: Math.max(0, ...dishes.map((d) => d.id)) + 1 }]
  // One dish on its own goes on as it always has.
  const onPick = (found: Found) => (dishes.length ? props.onDishes?.(withDish(found)) : props.onPick(found))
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

  // Drawn inside the tap, so that the iPhone lets the search box open the keyboard.
  const add = (dish: Picked) =>
    flushSync(() => {
      setDishes(withDish(dish))
      setQuery('')
      setScreen(null)
    })
  const goBack = () => {
    if (screen) setScreen(null)
    else if (dishes.length) setScreen({ leave: true })
    else back?.()
  }

  return (
    <div className="find">
      {(screen || back) && (
        <button
          type="button"
          className="find-back"
          aria-label="Back"
          onClick={(event) => {
            // With no dish added, Back goes on as it always has.
            if (dishes.length) dropSecondTap(event)
            goBack()
          }}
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
          {dishes.length > 0 && (
            <>
              <DishList
                dishes={dishes}
                onRemove={(id, tap) => {
                  dropSecondTap(tap)
                  setDishes(dishes.filter((d) => d.id !== id))
                }}
              />
              <button
                type="button"
                className="find-second"
                onClick={(event) => {
                  dropSecondTap(event)
                  props.onDishes?.(dishes)
                }}
              >
                Next
              </button>
            </>
          )}
          <label>
            Dish name
            <input
              type="search"
              // biome-ignore lint/a11y/noAutofocus: the next thing to do is search, and it saves a tap
              autoFocus={dishes.length > 0}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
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
          onAdd={add}
          onOwn={() => setScreen({ own: screen.food.name })}
        />
      )}
      {screen && 'own' in screen && <OwnView name={screen.own} onUse={onPick} onAdd={add} />}
      {screen && 'leave' in screen && (
        <>
          <h1>Leave these dishes?</h1>
          <p>Not saved yet: {mealOf(dishes).name}</p>
          <button type="button" className="find-main" onClick={() => setScreen(null)}>
            Keep them
          </button>
          <button type="button" className="find-second" onClick={() => back?.()}>
            Leave them
          </button>
        </>
      )}
    </div>
  )
}
