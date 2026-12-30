import { Header, Unread } from '../App'
import { type Meal, today } from '../meals'
import { daysSaved } from './days'

export function Settings({ meals, back }: { meals: Meal[] | null; back: () => void }) {
  const days = meals && daysSaved(meals, today())
  return (
    <main>
      <Header title="Settings" back={back} />
      {days === null ? (
        <Unread what="meals" />
      ) : (
        <>
          <h2>Days with a meal saved</h2>
          <p>Last 7 days: {`${days.last} of 7`}</p>
          <p>7 days before: {`${days.before} of 7`}</p>
        </>
      )}
    </main>
  )
}
