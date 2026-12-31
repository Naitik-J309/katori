// SAMPLE DATA, MADE UP. Every name, number and source here is invented.
// The app shows these until there is a food list that may be published.
import type { Food, FoodList } from './foods'

const from = (source: string) => ({ source, page: 'p. 1', how: 'made up' })

export const sample: FoodList = {
  count: 6,
  credits: {
    'sample-a': 'SAMPLE source A (invented)',
    'sample-b': 'SAMPLE source B (invented)',
  },
  foods: [
    {
      id: 'sample-dal',
      name: 'Sample dal',
      other_names: ['daal', 'dahl'],
      unit: 'g',
      tag: 'Estimate',
      carbs_100g: 10,
      kcal_100g: 80,
      missing: [],
      portions: [
        { name: 'small bowl', grams: 150, carbs: 15, calories: 120, printed: false },
        { name: 'big bowl', grams: 250, carbs: 25, calories: 200, printed: false },
      ],
      sources: { carbs: from('sample-a'), calories: from('sample-a') },
      count_by_portion: false,
      look: [],
    },
    {
      id: 'sample-roti',
      name: 'Sample roti',
      other_names: ['chapati', 'phulka'],
      unit: 'g',
      tag: 'Label',
      carbs_100g: 50,
      kcal_100g: 300,
      missing: [],
      portions: [{ name: 'piece', grams: 40, carbs: 20, calories: 120, printed: true }],
      sources: { carbs: from('sample-b'), calories: from('sample-b') },
      count_by_portion: true,
      look: [],
    },
    {
      id: 'sample-idli',
      name: 'Sample idli',
      other_names: ['idly'],
      unit: 'g',
      tag: 'Estimate',
      carbs_100g: 20,
      kcal_100g: null,
      missing: ['kcal_100g'],
      portions: [{ name: 'piece', grams: null, carbs: 9, calories: null, printed: false }],
      sources: { carbs: from('sample-b'), calories: null },
      count_by_portion: true,
      look: ['Sample warning: size varies between kitchens'],
    },
    {
      id: 'sample-halwa',
      name: 'Sample halwa',
      other_names: [],
      unit: 'g',
      tag: 'Estimate',
      carbs_100g: null,
      kcal_100g: 350,
      missing: ['carbs_100g'],
      portions: [{ name: 'bowl', grams: 100, carbs: null, calories: 350, printed: false }],
      sources: { carbs: null, calories: from('sample-a') },
      count_by_portion: false,
      look: [],
    },
    {
      id: 'sample-lassi',
      name: 'Sample lassi',
      other_names: ['chaas'],
      unit: 'ml',
      tag: 'Label',
      carbs_100g: 8,
      kcal_100g: 60,
      missing: [],
      portions: [{ name: 'glass', grams: 200, carbs: 16, calories: 120, printed: true }],
      sources: { carbs: from('sample-b'), calories: from('sample-b') },
      count_by_portion: false,
      look: [],
    },
    {
      id: 'sample-poha',
      name: 'Sample poha',
      other_names: ['pohe'],
      unit: 'g',
      tag: 'Estimate',
      carbs_100g: 22,
      kcal_100g: 130,
      missing: [],
      portions: [],
      sources: { carbs: from('sample-a'), calories: from('sample-a') },
      count_by_portion: false,
      look: [],
    },
  ],
}

export function sampleFood(id: string): Food {
  const food = sample.foods.find((f) => f.id === `sample-${id}`)
  if (!food) throw new Error(`no sample food ${id}`)
  return food
}
