import { readList, savedList } from '../meals'

// Her own quick foods, in the order she added them. Unknown carbs are null, never 0.
export type Food = { name: string; carbs: number | null; note: string }

const KEY = 'katori.low'

const read = () =>
  readList<Food>(
    KEY,
    (food) =>
      typeof food.name === 'string' &&
      typeof food.note === 'string' &&
      (food.carbs === null || typeof food.carbs === 'number'),
  )

export const savedFoods = () => savedList(read)

// Stores the list after `edit`. Throws when it was not stored.
function rewrite(edit: (foods: Food[]) => void): Food[] {
  const foods = read()
  edit(foods)
  localStorage.setItem(KEY, JSON.stringify(foods))
  return foods
}

export const addFood = (food: Food) => rewrite((foods) => foods.push(food))

// Puts `next` in the place of the food at `index`, or takes it out when there is no `next`.
// `old` is the food she was shown; another one in its place is not touched.
export const changeFood = (index: number, old: Food, next?: Food) =>
  rewrite((foods) => {
    if (JSON.stringify(foods[index]) !== JSON.stringify(old)) throw new Error('food has moved')
    if (next) foods.splice(index, 1, next)
    else foods.splice(index, 1)
  })

export const restoreFood = (index: number, food: Food) => rewrite((foods) => foods.splice(index, 0, food))
