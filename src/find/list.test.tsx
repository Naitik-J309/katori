// Every food, number and credit line here is made up.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { DishView, FindDish, Results } from './FindDish'
import {
  amountStep,
  type Food,
  type FoodList,
  formatCarbs,
  measuresFor,
  searchFoods,
  toResult,
  totals,
} from './foods'

const noop = () => {}
const from = (source: string, page = 'p. 7') => ({ source, page, how: 'made up' })

const portion = (name: string, carbs: number | null = 31, calories: number | null = 170) => ({
  name,
  grams: 130,
  carbs,
  calories,
  printed: false,
})

const made = (name: string, more: Partial<Food> = {}): Food => ({
  id: name,
  name,
  other_names: [],
  unit: 'g',
  tag: 'Estimate',
  carbs_100g: 17,
  kcal_100g: 90,
  missing: [],
  portions: [portion('1 bowl')],
  sources: { carbs: from('a'), calories: from('a') },
  count_by_portion: false,
  look: [],
  ...more,
})

const counted = (name: string, label: string, more: Partial<Food> = {}) =>
  made(name, { portions: [portion(label)], count_by_portion: true, ...more })

// One made-up food for each odd portion.
const bowl = made('Zorba (home, plain)', { region: 'in-made' })
const stall = made('Zorba (stall, plain)', {
  region: 'sg-made',
  same_food: bowl.id,
  portions: [portion('1½ bowls', 47, 260)],
})
const threeQuarter = counted('Quibb mash', '¾ bowl')
const one = counted('Fennick ball', '1')
const two = counted('Plimsy bite', '2')
const six = counted('Draxel chip', '6 pieces')
const hundred = made('Vompa grain', { portions: [portion('100 g', 27, 130)], carbs_100g: 27 })
const untagged = counted('Untagged gloop', '1 bowl', { tag: null })
const noNumber = made('Mystery wobble', {
  carbs_100g: null,
  kcal_100g: null,
  portions: [portion('1 bowl', null, null)],
  sources: { carbs: null, calories: null },
})
const bundled = counted('Bundle tiffin', '1 plate', {
  sources: { carbs: null, calories: null },
  portion_source: from('c', 'p. 9'),
})
const trace = counted('Thin sip', '1 cup', { portions: [portion('1 cup', 0.3, 4)] })

const list: FoodList = {
  count: 11,
  credits: {
    a: 'MADE UP book A, licence invented',
    b: 'MADE UP paper B, https://example.invalid/a-long-made-up-address',
    c: 'MADE UP board C, comes as it is',
  },
  foods: [bowl, stall, threeQuarter, one, two, six, hundred, untagged, noNumber, bundled, trace],
}

const dish = (food: Food, amount = 1) =>
  renderToStaticMarkup(
    <DishView
      list={list}
      food={food}
      measureIndex={0}
      amount={amount}
      onMeasure={noop}
      onAmount={noop}
      onUse={noop}
      onOwn={noop}
    />,
  )
const results = (query: string, foods = list.foods) =>
  renderToStaticMarkup(<Results list={{ ...list, foods }} query={query} onChoose={noop} onOwn={noop} />)
const reads = (food: Food, amount = 1) => dish(food, amount).match(/<strong>(.*?)<\/strong>/)?.[1]
const note = (food: Food, amount = 1) => toResult(food, measuresFor(food)[0], amount)?.note

describe('portions read right', () => {
  test('"1 bowl" at one and a half is "1½ bowl"', () => {
    expect(reads(bowl)).toBe('1 bowl')
    expect(reads(bowl, 1.5)).toBe('1½ bowl')
    expect(note(bowl, 1.5)).toBe('1.5 × bowl, Estimate')
  })

  test('other portions that start with a number are multiplied', () => {
    for (const [food, label] of [
      [threeQuarter, '¾ bowl'],
      [stall, '1½ bowls'],
      [six, '6 pieces'],
      [hundred, '100 g'],
    ] as const) {
      expect(reads(food)).toBe(label)
      expect(reads(food, 1.5)).toBe(`1½ × ${label}`)
      expect(note(food, 1.5)).toBe(`1.5 × ${label}, Estimate`)
    }
  })

  test('a bare "1" is "1 piece"', () => {
    expect(reads(one)).toBe('1 piece')
    expect(reads(one, 0.5)).toBe('½ piece')
    expect(dish(one)).toContain('1 piece</button>')
    expect(note(one)).toBe('1 × piece, Estimate')
  })

  test('a bare "2" is "2 pieces", and + gives "3 pieces" with 1.5 times the carbs', () => {
    expect(reads(two)).toBe('2 pieces')
    expect(dish(two)).toContain('2 pieces</button>')
    const more = amountStep(1, 1)
    expect(reads(two, more)).toBe('3 pieces')
    expect(totals(measuresFor(two)[0], more).carbs).toBe(Math.round(31 * 1.5))
    expect(note(two, more)).toBe('1.5 × 2 pieces, Estimate')
  })

  test('"100 g" is offered once', () => {
    expect(measuresFor(hundred)).toEqual([{ label: '100 g', carbs: 27, calories: 130 }])
  })

  test('no tag shows none', () => {
    expect(dish(untagged)).not.toContain('find-tag')
    expect(results('gloop')).not.toContain('find-tag')
    expect(note(untagged)).toBe('1 × bowl')
  })

  test('the source of a portion is shown as the source', () => {
    expect(dish(bundled)).toContain('Source: MADE UP board C, comes as it is, p. 9')
    expect(dish(bundled)).not.toContain('not known')
  })

  test('0.3 g is "less than 1 g", never 0', () => {
    expect(dish(trace)).toContain('less than 1 g')
    expect(dish(trace)).not.toContain('about 0')
    expect(toResult(trace, measuresFor(trace)[0], 1)?.carbs).toBe(0.3)
    expect(toResult(trace, measuresFor(trace)[0], 1.5)?.carbs).toBe(0.45)
    expect(formatCarbs(0)).toBe('about 0 g')
  })

  test('no number is "not known"', () => {
    expect(dish(noNumber)).toContain('not known')
    expect(dish(noNumber)).not.toContain('about 0')
  })
})

describe('search', () => {
  const names = (query: string, foods = list.foods) => searchFoods(foods, query).map((f) => f.name)

  test('every word must match, in any order', () => {
    for (const query of ['zorba plain', 'PLAIN  zorba', 'home, plain']) {
      expect(names(query)[0]).toBe('Zorba (home, plain)')
    }
    expect(names('zorba purple')).toEqual([])
    expect(names(' , ')).toEqual([])
  })

  test('words may match across the name and the other names', () => {
    const food = made('Kiver (plain)', { other_names: ['Oddle'] })
    expect(names('oddle plain', [food])).toEqual(['Kiver (plain)'])
  })

  test('starting with her word comes first, then Indian before Singapore, then the name', () => {
    const foods = [
      made('Blue kiver', { region: 'in-made' }),
      made('Kiver ant', { region: 'sg-made' }),
      made('Kiver yam'),
      made('Kiver tart', { region: 'in-made' }),
      made('Kiver bun', { region: 'in-made' }),
      made('Red kiver', { region: 'sg-made' }),
    ]
    expect(names('kiver', foods)).toEqual([
      'Kiver bun',
      'Kiver tart',
      'Kiver yam', // no region: after Indian, before Singapore
      'Kiver ant',
      'Blue kiver',
      'Red kiver',
    ])
  })

  test('another name that starts with her word counts', () => {
    const foods = [
      made('Flat disc', { region: 'in-made', other_names: ['Kiver'] }),
      made('Kiver roll', { region: 'sg-made' }),
    ]
    expect(names('kiver', foods)).toEqual(['Flat disc', 'Kiver roll'])
  })

  test('a linked pair stays together, home first, ranked by the one that matches better', () => {
    const home = made('Spiced mello', { region: 'in-made' })
    // Only the Singapore name starts with her word.
    const linked = made('Mello cup', { region: 'sg-made', same_food: home.id })
    const foods = [
      made('Old mello', { region: 'in-made' }),
      linked,
      made('Mello zed', { region: 'in-made' }),
      home,
    ]
    expect(names('mello', foods)).toEqual(['Mello zed', 'Spiced mello', 'Mello cup', 'Old mello'])
  })

  test('the other half of a pair comes too, even when only one matches', () => {
    const home = made('Spiced mello', { region: 'in-made' })
    const linked = made('Stall cup', { region: 'sg-made', same_food: home.id })
    for (const query of ['stall', 'spiced']) {
      expect(names(query, [linked, home])).toEqual(['Spiced mello', 'Stall cup'])
    }
  })

  test('a link to a food that is not in the list does no harm', () => {
    expect(names('cup', [made('Stall cup', { same_food: 'gone' })])).toEqual(['Stall cup'])
  })

  test('every result list ends with typing the carbs', () => {
    const end = /Not here\? Type the carbs yourself<\/button>$/
    expect(results('zorba')).toMatch(end)
    expect(results('nothing like this')).toMatch(end)
    expect(results('')).toBe('')
  })
})

describe('credits', () => {
  test('Find a dish shows every credit line of the list, word for word', () => {
    const html = renderToStaticMarkup(<FindDish list={list} onPick={noop} />)
    expect(html).toContain('Where the numbers come from')
    for (const line of Object.values(list.credits)) expect(html).toContain(`>${line}</p>`)
  })

  test('result rows leave the credit out; the food’s own screen keeps it', () => {
    const html = results('zorba')
    expect(html).not.toContain('MADE UP')
    expect(html).not.toContain('p. 7')
    expect(dish(bowl)).toContain('Source: MADE UP book A, licence invented, p. 7')
  })
})
