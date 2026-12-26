# Design boards

A board is a drawing of one screen as it should look, at one size: `boards/<screen>.<size>.html`. Open it in a browser, or see every board beside the built screen in [README.md](README.md).

- `screens.json` lists the screens, the two sizes, and how much a screen may differ from its board.
- `fixture.json` is the made-up data that boards and app both show. Never put real figures in it.
- `boards/board.css` is the boards' own copy of the styles. A change to the app's styles does not reach it, so it shows up as a difference.
- `pictures/` and `README.md` are written by the commands below.

A screen can `press` buttons that open a dialog, and `pick` options in a form's dropdowns, before its picture is taken.

## Change how a screen looks

1. Edit the board's HTML, or `board.css` when the change is in the styles.
2. Change the app to match.
3. Run the comparison and commit the boards, the pictures and `README.md`:

```sh
pnpm design:compare
```

It prints the difference for each screen, size and theme, and fails when one is above `drift.allowed` in `screens.json`. When a difference is meant to stay, add it to `drift.accepted` with a reason. To see the numbers without writing anything, as CI does on every pull request:

```sh
pnpm design:compare --check
```

## Add a screen

Add it to `screens.json`, and its data to `apps/api/dev/design-fixture.ts`. Then run these, with the screen's id in place of `my-screen`:

```sh
pnpm design:fixture
pnpm design:draw my-screen
pnpm design:compare
```

`design:draw` copies the app as it is now, over any board the screen already has, so it is only a start: check the drawing against what the screen should be. Do not use it to make a failing comparison pass. It leaves `board.css` alone, so add the styles of new parts there. A test fails when a route has no board.

## Where the first boards come from

The first boards were drawn from the app after its look was matched to [Balance](https://github.com/Altirix/balance). They record that look. They do not prove that it was right.
