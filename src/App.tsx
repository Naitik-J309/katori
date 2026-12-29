import { type FormEvent, useState } from 'react'
import { addMeal, savedMeals } from './meals'

export function App() {
  const [meals, setMeals] = useState(savedMeals)
  const [status, setStatus] = useState('')

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const typed = new FormData(form)
    const text = (field: string) => String(typed.get(field) ?? '').trim()
    // Number('') is 0, so an empty field must never reach it.
    if (!text('carbs')) return
    try {
      setMeals(
        addMeal({
          name: text('name'),
          carbs: Number(text('carbs')),
          calories: text('calories') ? Number(text('calories')) : null,
          note: text('note'),
          date: text('date') || new Date().toLocaleDateString('en-CA'),
        }),
      )
    } catch {
      setStatus('Not saved')
      return
    }
    form.reset()
    setStatus('Saved')
  }

  return (
    <main>
      <h1>Katori</h1>
      <form onSubmit={save} onInput={() => setStatus((s) => (s === 'Saved' ? '' : s))}>
        <p>
          <label>
            Name <input name="name" autoComplete="off" />
          </label>
        </p>
        <p>
          <label>
            Carbs (g) <input name="carbs" type="number" min="0" step="any" inputMode="decimal" required />
          </label>
        </p>
        <p>
          <label>
            Calories <input name="calories" type="number" min="0" step="any" inputMode="decimal" />
          </label>
        </p>
        <p>
          <label>
            Note <input name="note" autoComplete="off" />
          </label>
        </p>
        <p>
          <label>
            Date <input name="date" type="date" />
          </label>
        </p>
        <button type="submit">Save</button>
        <p role="status">{status}</p>
      </form>
      <ul aria-label="Saved meals">
        {meals.map((meal, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: counted from the oldest end, so a key stays on its meal
          <li key={meals.length - i}>
            <div>{meal.name}</div>
            <div>Carbs: {meal.carbs} g</div>
            <div>Calories: {meal.calories ?? 'unknown'}</div>
            <div>{meal.note}</div>
            <div>{meal.date}</div>
          </li>
        ))}
      </ul>
    </main>
  )
}
