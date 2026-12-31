// The one sugar reading on a past meal. A record only: nothing here reads the number.
import { useRef, useState } from 'react'

const UNITS = ['mmol/L', 'mg/dL'] as const
type Unit = (typeof UNITS)[number]
// `value` is the text she typed; `time` is HH:MM, or '' when not known.
export type Sugar = { value: string; unit: Unit; time: string }

// The unit she picked. Anything else stored there counts as not picked.
const KEY = 'katori.sugarUnit'
function pickedUnit(): Unit | undefined {
  try {
    const stored = localStorage.getItem(KEY)
    return UNITS.find((unit) => unit === stored)
  } catch {
    return undefined
  }
}

// Checked here and not with the meals, so a damaged reading never hides or blocks a meal.
function isSugar(sugar: unknown): sugar is Sugar {
  const { value, unit, time } = (sugar ?? {}) as Partial<Sugar>
  return typeof value === 'string' && typeof time === 'string' && UNITS.some((known) => known === unit)
}

export function SugarLine({ sugar }: { sugar: unknown }) {
  if (sugar === undefined) return null
  if (!isSugar(sugar)) return <span className="about">Sugar reading can't be read</span>
  const when = sugar.time ? ` at ${sugar.time}` : ', time not known'
  return <span className="about">{`Sugar ${sugar.value} ${sugar.unit}${when}`}</span>
}

// The boxes for the meal form, and `read` for what to store with the meal when she saves.
export function useSugar(saved: unknown) {
  const old = isSugar(saved) ? saved : undefined
  const [value, setValue] = useState(old?.value ?? '')
  const [picked, setPicked] = useState(pickedUnit)
  const [picking, setPicking] = useState(false)
  const time = useRef<HTMLInputElement>(null)
  // A saved reading keeps its own unit: another one would change what her number means.
  const unit = old?.unit ?? picked

  function pick(next: Unit) {
    setPicked(next)
    setPicking(false)
    try {
      localStorage.setItem(KEY, next)
    } catch {
      // She is asked again next time.
    }
  }

  function read(): { sugar?: Sugar; unfinished?: boolean; noNumber?: boolean } {
    const typed = value.trim()
    if (!typed || !unit) {
      // A time she typed, even half of one, is never thrown away: she is asked about it.
      const at = time.current
      if (at && (at.validity.badInput || (at.value && at.value !== old?.time))) return { noNumber: true }
      // An empty box removes a reading. A damaged one stays until she types over it.
      return old ? {} : { sugar: saved as Sugar | undefined }
    }
    const unfinished = time.current?.validity.badInput
    // A half typed time: the old time stays only with the old number.
    const kept = typed === old?.value ? old.time : ''
    return {
      sugar: { value: typed, unit, time: unfinished ? kept : (time.current?.value ?? '') },
      unfinished,
    }
  }

  const boxes = (
    <>
      <h2>Sugar reading</h2>
      {saved !== undefined && !old && <SugarLine sugar={saved} />}
      {(!unit || picking) && (
        <div className="notice units">
          <span className="muted">Unit</span>
          {UNITS.map((choice) => (
            <button key={choice} type="button" onClick={() => pick(choice)}>
              {choice}
            </button>
          ))}
        </div>
      )}
      {unit && (
        <>
          <div className="box">
            <input
              aria-label={`Sugar reading (${unit})`}
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            <span>{unit}</span>
          </div>
          <label>
            Time of reading
            {/* No form has this id, so a half typed time never stops the meal from saving. */}
            <input type="time" form="none" ref={time} defaultValue={old?.time} />
          </label>
          {!old && !picking && (
            <button type="button" className="plain" onClick={() => setPicking(true)}>
              Change unit
            </button>
          )}
        </>
      )}
    </>
  )

  return { boxes, read }
}
