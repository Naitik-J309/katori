// @ts-expect-error the project has no Node types, and Vitest returns '' for CSS imports
import { readdirSync, readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { DishView, FindDish, Results } from './FindDish'
import {
  amountStep,
  formatCalories,
  formatCarbs,
  measuresFor,
  ownResult,
  searchFoods,
  toResult,
  totals,
} from './foods'
import { sample, sampleFood } from './sample-foods'

const noop = () => {}
const names = (query: string) => searchFoods(sample.foods, query).map((f) => f.name)

const results = (query: string) =>
  renderToStaticMarkup(<Results list={sample} query={query} onChoose={noop} onOwn={noop} />)

const dish = (id: string, amount = 1, measureIndex = 0) =>
  renderToStaticMarkup(
    <DishView
      list={sample}
      food={sampleFood(id)}
      measureIndex={measureIndex}
      amount={amount}
      onMeasure={noop}
      onAmount={noop}
      onUse={noop}
      onOwn={noop}
    />,
  )

describe('search', () => {
  test('matches the name and the other names, ignoring capitals', () => {
    for (const query of ['SAMPLE DAL', 'dal', 'Daal', 'DAHL']) expect(names(query)).toEqual(['Sample dal'])
    expect(names(' idly ')).toEqual(['Sample idli'])
  })

  test('a blank or unmatched query finds nothing', () => {
    expect(names('')).toEqual([])
    expect(names('   ')).toEqual([])
    expect(names('pizza')).toEqual([])
  })
})

describe('amount', () => {
  test('goes up and down in halves and never below a half', () => {
    expect(amountStep(1, 1)).toBe(1.5)
    expect(amountStep(1.5, -1)).toBe(1)
    expect(amountStep(0.5, -1)).toBe(0.5)
  })

  test('a count-by-portion dish is never offered by weight', () => {
    expect(measuresFor(sampleFood('roti')).map((m) => m.label)).toEqual(['piece'])
  })

  test('other dishes offer their portions and then 100 g or 100 ml', () => {
    expect(measuresFor(sampleFood('dal')).map((m) => m.label)).toEqual(['small bowl', 'big bowl', '100 g'])
    expect(measuresFor(sampleFood('lassi')).map((m) => m.label)).toEqual(['glass', '100 ml'])
    expect(measuresFor(sampleFood('poha'))).toEqual([{ label: '100 g', carbs: 22, calories: 130 }])
  })

  test('carbs and calories follow the amount, as whole numbers', () => {
    const [bowl] = measuresFor(sampleFood('dal'))
    expect(totals(bowl, 1)).toEqual({ carbs: 15, calories: 120 })
    expect(totals(bowl, 1.5)).toEqual({ carbs: 23, calories: 180 })
    expect(totals(bowl, 0.5)).toEqual({ carbs: 8, calories: 60 })
  })
})

describe('unknown numbers', () => {
  test('stay unknown, never 0', () => {
    expect(totals(measuresFor(sampleFood('idli'))[0], 2)).toEqual({ carbs: 18, calories: null })
    for (const measure of measuresFor(sampleFood('halwa'))) expect(totals(measure, 2).carbs).toBeNull()
  })

  test('are worded as not known', () => {
    expect(formatCarbs(null)).toBe('not known')
    expect(formatCalories(null)).toBe('not known')
    expect(formatCarbs(23)).toBe('about 23 g')
    expect(formatCalories(180)).toBe('about 180 calories')
  })
})

describe('what is handed back', () => {
  test('name, carbs, calories and a note saying how much and the tag', () => {
    const food = sampleFood('dal')
    expect(toResult(food, measuresFor(food)[0], 1.5)).toEqual({
      name: 'Sample dal',
      carbs: 23,
      calories: 180,
      note: '1.5 × small bowl, Estimate',
    })
  })

  test('unknown calories pass on as null, unknown carbs pass on nothing', () => {
    const idli = sampleFood('idli')
    expect(toResult(idli, measuresFor(idli)[0], 1)?.calories).toBeNull()
    const halwa = sampleFood('halwa')
    expect(toResult(halwa, measuresFor(halwa)[0], 1)).toBeNull()
  })

  test('her own carbs: a name and a number of 0 or more, calories unknown', () => {
    expect(ownResult(' Kheer ', '32.5')).toEqual({
      name: 'Kheer',
      carbs: 32.5,
      calories: null,
      note: 'Carbs typed in',
    })
    expect(ownResult('Water', '0')?.carbs).toBe(0)
    for (const bad of ['', '  ', '-1', 'abc', '12g', 'Infinity']) expect(ownResult('Kheer', bad)).toBeNull()
    expect(ownResult('  ', '10')).toBeNull()
  })
})

describe('screens', () => {
  test('starts with a dish name box and no dishes listed', () => {
    const html = renderToStaticMarkup(<FindDish list={sample} onPick={noop} />)
    expect(html).toContain('Dish name')
    expect(html).toContain('<input')
    expect(html).not.toContain('Sample dal')
  })

  test('each result shows its tag, source and warnings', () => {
    const html = results('idli')
    expect(html).toContain('Sample idli')
    expect(html).toContain('Estimate')
    expect(html).toContain('SAMPLE source B (invented)')
    expect(html).toContain('Sample warning: size varies between kitchens')
    expect(html).not.toContain('Type the carbs yourself')
  })

  test('no match offers typing the carbs', () => {
    expect(results('pizza')).toContain('Type the carbs yourself')
    expect(results('')).not.toContain('Type the carbs yourself')
  })

  test('a chosen dish shows the amount, the numbers, the tag and the source', () => {
    const html = dish('dal', 1.5)
    for (const text of ['1½', 'about 23 g', 'about 180 calories', 'Estimate', 'SAMPLE source A (invented)']) {
      expect(html).toContain(text)
    }
    for (const text of ['aria-label="Less"', 'aria-label="More"', 'big bowl', '100 g', '>Next<']) {
      expect(html).toContain(text)
    }
    expect(dish('dal', 1, 1)).toContain('about 25 g')
  })

  test('unknown calories show as not known, with the warning and no weight choice', () => {
    const html = dish('idli')
    expect(html).toContain('about 9 g')
    expect(html).toContain('not known')
    expect(html).not.toContain('about 0')
    expect(html).toContain('Sample warning: size varies between kitchens')
    expect(html).not.toContain('100 g')
  })

  test('unknown carbs cannot be used; she is offered to type her own', () => {
    const html = dish('halwa')
    expect(html).toContain('not known')
    expect(html).not.toContain('about 0')
    expect(html).not.toContain('>Next<')
    expect(html).toContain('Type the carbs yourself')
  })
})

describe('source files', () => {
  const sources: { file: string; text: string }[] = (readdirSync('src/find', { recursive: true }) as string[])
    .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.|sample-foods/.test(file))
    .map((file) => ({ file, text: readFileSync(`src/find/${file}`, 'utf8') }))

  test('nothing is fetched from the internet and the sample stays out of the app', () => {
    expect(sources.length).toBeGreaterThan(0)
    for (const { file, text } of sources) {
      expect(text, file).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|https?:\/\/|sample-foods/)
    }
  })

  test('no colour is written in src/find; colours come from src/tokens.css', () => {
    const colour =
      /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|\b(color|background|border[\w-]*)\s*:[^;\n]*\b(white|black|red|green|blue|gr[ae]y|yellow|orange)\b/i
    for (const { file, text } of sources) expect(text, file).not.toMatch(colour)
  })
})

test('no sample dish says Measured, in the data or on any screen', () => {
  for (const food of sample.foods) {
    expect(food.tag).not.toBe('Measured')
    expect(results(food.name)).toContain(food.name)
    expect(results(food.name)).not.toContain('Measured')
    measuresFor(food).forEach((measure, index) => {
      expect(dish(food.id.replace('sample-', ''), 1, index)).not.toContain('Measured')
      expect(toResult(food, measure, 1)?.note ?? '').not.toContain('Measured')
    })
  }
})
