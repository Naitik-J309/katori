import { readList, savedList } from '../meals'
import { changeItem, live, type Marks, newMarks, restoreItem } from '../records'

// Her own quick foods, in the order she added them. Unknown carbs are null, never 0.
// Every saved food has the marks.
export type Food = { name: string; carbs: number | null; note: string } & Partial<Marks>

const KEY = 'katori.low'

export const isFood = (food: Partial<Food>) =>
  typeof food.name === 'string' &&
  typeof food.note === 'string' &&
  (food.carbs === null || typeof food.carbs === 'number')

const read = () => readList<Food>(KEY, isFood)

export const savedFoods = () => savedList(() => live(read()))

// Stores the list after `edit`. Throws when it was not stored.
function rewrite(edit: (foods: Food[]) => void): Food[] {
  const foods = read()
  edit(foods)
  localStorage.setItem(KEY, JSON.stringify(foods))
  return live(foods)
}

export const addFood = (food: Food) => rewrite((foods) => foods.push({ ...food, ...newMarks() }))

// Puts `next` in the place of the food at `index`, or takes it out when there is no `next`.
// `old` is the food she was shown; another one in its place is not touched.
export const changeFood = (index: number, old: Food, next?: Food) =>
  rewrite((foods) => changeItem(foods, index, old, next))

export const restoreFood = (index: number, food: Food) => rewrite((foods) => restoreItem(foods, index, food))
