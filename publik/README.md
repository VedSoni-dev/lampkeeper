# publik listing: decisions and what is left

**Listing type.** publik's rules sort apps by who runs the code. Each person runs their own copy of Lampkeeper in their own Cloudflare account, so it is "people install and run it themselves", not `hosted_web` (that needs one address for everybody). The app token is then public by design and is committed.

**Sign in with publik.** The gate is built (`src/publik.ts`, `gate()` in `src/keeper.ts`, `Gate` in `ui/app.js`). It turns on when `src/publik-app-token.ts` holds a token. After a person's own passphrase, the Worker makes one publik install for that person, keeps its key encrypted, and shows the sign-in in a frame on the page. There is no way past it. After it, the person can still choose another AI account for the work.
Without a token (a build from source before listing), there is no gate and a publik key can be pasted in Settings.

**To check when a token exists**
- `POST /installs` accepts `os: "web"` for this listing type
- `embed.js` works on a `workers.dev` address (publik sends no frame restriction today)
- The first screen after the passphrase is Sign in with publik, and a model call works with the install key

**Steps**
1. Make the repository public
2. `POST /api/submit/derive`, compare with `manifest.draft.json`, fix `outputType`
3. Upload a square ChatGPT logo for `alternativeTo`, approve the device sign-in, publish
4. If the slug is not `lampkeeper`, change `APP_SLUG` in `src/publik.ts`
5. Mint the app token, put it in `src/publik-app-token.ts`, run the checks above
