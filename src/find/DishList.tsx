import { type Dish, filled, formatCarbs, mealOf } from './foods'

/** The dishes so far and their total. With `onType`, a dish with unknown carbs has a box for them. */
export function DishList(props: {
  dishes: Dish[]
  onRemove: (id: number, tap: { clientX: number; clientY: number }) => void
  onType?: (id: number, typed: string) => void
}) {
  const { total, leftOut } = mealOf(props.dishes)
  const without = leftOut.length ? `, without ${leftOut.join(', ')}` : ''
  return (
    <>
      <ul className="dishes" aria-label="Dishes in this meal">
        {props.dishes.map((dish) => (
          <li key={dish.id}>
            <span>
              <strong>{dish.name}</strong> {formatCarbs(filled(dish).carbs)}
            </span>
            <button
              type="button"
              aria-label={`Remove ${dish.name}`}
              onClick={(event) => props.onRemove(dish.id, event)}
            >
              Remove
            </button>
            {props.onType && dish.carbs === null && (
              <label>
                Carbs in {dish.name} (g)
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={dish.typed ?? ''}
                  onChange={(event) => props.onType?.(dish.id, event.target.value)}
                />
              </label>
            )}
          </li>
        ))}
      </ul>
      <p aria-live="polite">{`Total ${formatCarbs(total)}${without}`}</p>
    </>
  )
}
