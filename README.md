# Pocket assistant

A private assistant for one person, installed on an Android phone from Chrome. It keeps tasks, notes, training and Google Calendar in one place and sends phone notifications. Notes without a date keep coming back until they are done.

It runs as one Cloudflare Worker with a D1 database. A timer checks for due reminders every minute.

## Set it up

### 1. Put it online
1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages**, create an application and import this GitHub repository.
2. Leave the build command empty. The deploy command is `npx wrangler deploy`. The first deploy creates the database.
3. In the Worker's **Settings > Variables and Secrets**, add a **Secret** called `APP_PASSWORD`, with at least 12 characters. Use a long, unique one: it protects everything in the app.
4. Open the Worker's `workers.dev` address in Chrome on the phone and sign in. In Chrome's menu, choose **Add to Home screen > Install**.
5. Open the app from its new icon and tap **Turn on reminders**. In **Settings**, tap **Send a test**.

### 2. Connect Google Calendar
1. In the [Google Cloud console](https://console.cloud.google.com), create a project and enable the **Google Calendar API**.
2. Set up the OAuth consent screen with audience **External**, then publish it to **In production**. In "Testing", Google signs the app out every 7 days.
3. Create an OAuth client of type **Web application**. Add this redirect address, using your own address: `https://YOUR-APP.workers.dev/auth/callback`
4. Add its two values to Cloudflare as secrets: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. In the app, open **Settings > Connect Google Calendar**. Google warns that the app isn't verified, because it is your own. Check that the address is yours, then choose **Advanced** and continue.

### 3. Connect the AI
1. Create a key in the [Claude Console](https://platform.claude.com) and add credit. It is billed by use, separately from a Claude subscription. Set a monthly spend limit there.
2. Add it to Cloudflare as the secret `ANTHROPIC_API_KEY`.
3. Optional: set `AI_MODEL` to use another model. The default is `claude-opus-5-6`. `claude-haiku-5-5` costs far less and is less capable.

Without the AI key, simple requests such as "take note…", "remind me to… tomorrow at 4" and "move… to 6" still work.

## Privacy
Items and chat are stored in your own Cloudflare database. With the AI on, each message sends the AI your recent chat, open items and the next 8 days of events. Notification text is encrypted on its way to the phone. Changing `APP_PASSWORD` signs out every device.

## Work on it
```
npm install
npm test
echo 'APP_PASSWORD="a long local password"' > .dev.vars
npm run dev
```
