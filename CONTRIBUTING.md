# Contributing

## Videos it did not fix

These are the reports that help most. Open an issue with:

- The line it prints for your file, and what the file came from. Please do not attach private videos.
- What you expected, and what you got.

## Code

You need Node 20 or newer. Run `npm test`. There is nothing to install.

To work on the page, serve the folder and open it: `python3 -m http.server`. The page and the command share the code in `src/`, so a fix there reaches both.

- Add a test that fails without your change.
- Keep it free of new dependencies.
- Make test files yourself, or use ones whose licence allows it.
- Write messages in plain words. Say what is wrong, then what to do.

For anything larger than a fix, open an issue first so we can agree on it.
