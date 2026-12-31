import { useState } from 'react'
import { dropSecondTap, Header, Unread } from '../App'
import { type Meal, today } from '../meals'
import { deleteEverything } from './clear'
import { daysSaved } from './days'

export function Settings(props: { meals: Meal[] | null; back: () => void; deleted: () => void }) {
  const [asking, setAsking] = useState(false)
  const [status, setStatus] = useState('')
  const days = props.meals && daysSaved(props.meals, today())
  const ask = (next: boolean) => {
    setAsking(next)
    setStatus('')
  }

  if (asking) {
    return (
      <main>
        <Header title="Are you sure?" back={() => ask(false)} />
        <p>This deletes from this phone:</p>
        <ul>
          <li>Your meals, with their sugar readings</li>
          <li>Your Low? foods</li>
          <li>Your sugar unit</li>
          <li>Any food list kept on this phone</li>
        </ul>
        <p>A copy opened in Safari is separate. Delete it there too.</p>
        <p>It cannot be undone.</p>
        <button
          type="button"
          onClick={(event) => {
            dropSecondTap(event)
            deleteEverything().then(props.deleted, () => setStatus('Not deleted'))
          }}
        >
          Delete everything
        </button>
        <button
          type="button"
          onClick={(event) => {
            dropSecondTap(event)
            ask(false)
          }}
        >
          Cancel
        </button>
        <p role="status">{status}</p>
      </main>
    )
  }

  return (
    <main>
      <Header title="Settings" back={props.back} />
      {days === null ? (
        <Unread what="meals" />
      ) : (
        <>
          <h2>Days with a meal saved</h2>
          <p>Last 7 days: {`${days.last} of 7`}</p>
          <p>7 days before: {`${days.before} of 7`}</p>
        </>
      )}
      {/* At the foot of the screen, away from where the next screen puts "Delete everything". */}
      <button
        type="button"
        className="bottom"
        onClick={(event) => {
          dropSecondTap(event)
          ask(true)
        }}
      >
        Delete everything on this phone
      </button>
    </main>
  )
}
