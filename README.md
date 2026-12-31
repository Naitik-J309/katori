# Katori

Katori is a small web app for counting the carbs in your meals. It remembers the meals you have already worked out, so a usual meal takes two taps to save again.

It only keeps a record. It is not medical advice, and it never suggests a dose.

## What it does

- **Save a meal** by typing its carbs, with a name, notes, calories and date if you like.
- **Repeat a usual meal** from the home screen.
- **Find a dish:** search, pick a portion and see roughly how many carbs it has. You can also type the carbs yourself.
- **Past meals:** change or delete a meal, and note a blood sugar reading with it.
- **Low?:** your own list of foods to have to hand.
- **Settings:** see on how many of the last 7 days, and of the 7 before, a meal was saved, or delete everything on this phone.
- **Works without internet** after the first visit, and can be added to a phone's Home Screen.

## Before you rely on it

- **The dishes in Find a dish are made up**, numbers and all. They only show how the screen works. Do not use them for real meals.
- Everything is stored only in the browser on your phone. There is no other copy: clearing the site's data deletes it. On an iPhone, Safari and the Home Screen app keep separate records.

## Running it

You need Node (the version is in `.nvmrc`).

```sh
npm ci
npm run dev
```

`npm run check` runs all the checks and tests, and builds the app. It also needs Google Chrome and [gitleaks](https://github.com/gitleaks/gitleaks).

No permission is given to reuse this code: see [LICENSE](LICENSE).
