# Unbound Quest Completer

An Unbound addon that automatically completes Discord quests in the background.

## How It Works

This plugin hooks into Discord's quest system through Unbound's module-patching API. It:

1. **Auto-enrolls** in available quests
2. **Auto-completes** quest tasks (video, activity, console, stream)
3. **Auto-claims** rewards when quests finish

It tries multiple approaches to complete quests:
- Discord's internal quest modules (via Unbound's `metro` API)
- Direct REST API calls to Discord's quest endpoints

## Installation

### Step 1: Build the plugin

You need Bun and the Unbound CLI to build the plugin:

```bash
# Install Bun (if you don't have it)
curl -fsSL https://bun.sh/install | bash

# Install dependencies
cd /path/to/unbound-quest-completer
bun install

# Build the plugin bundle
bun run build
```

This creates `dist/bundle.js` and updates `manifest.json` with the built output reference.

### Step 2: Host the bundle

Unbound installs addons from a URL. You need to host both `manifest.json` and `dist/bundle.js` somewhere publicly accessible.

**Option A: GitHub Pages** (free)
1. Push this folder to a GitHub repository
2. Enable GitHub Pages in repo settings
3. Your manifest URL will be: `https://<user>.github.io/<repo>/manifest.json`
4. Make sure `bundle.js` is at: `https://<user>.github.io/<repo>/dist/bundle.js`

**Option B: Netlify Drop** (free, no account needed)
1. Go to https://app.netlify.com/drop
2. Drag and drop the `unbound-quest-completer` folder
3. Netlify gives you a live URL
4. Your manifest URL: `https://<random-name>.netlify.app/manifest.json`

**Option C: Any static file host**
- Firebase Hosting, Vercel, Cloudflare Pages, etc.

### Step 3: Install in Unbound

1. Open Discord with Unbound installed
2. Go to Unbound settings → Add-ons
3. Tap "Install from URL" (or the + button)
4. Paste your manifest URL (e.g., `https://<your-host>/manifest.json`)
5. Tap Install
6. Enable the "Quest Completer" plugin in settings

## Configuration

The plugin supports these settings (edit `src/index.tsx` before building):

| Setting | Default | Description |
|---------|---------|-------------|
| `autoStart` | `true` | Automatically accept available quests |
| `autoComplete` | `true` | Complete enrolled quests in background |
| `autoClaim` | `true` | Claim rewards when quests finish |
| `skipVideoQuests` | `false` | Skip video-watching quests |
| `skipActivityQuests` | `false` | Skip game-activity quests |
| `debug` | `false` | More frequent checks + verbose logging |

## Troubleshooting

**"Quest module not found"**

Discord changes its internal module names with every update. If the plugin can't find Discord's quest modules:

1. Connect your phone to the Unbound Debugger:
   ```bash
   bunx @unbound-app/cli debug modules
   ```
2. Search for quest-related modules:
   ```
   » unbound.metro.findByProps('quests', 'enrollQuest', { lazy: false })
   ```
3. Update the property names in `src/index.tsx` to match what Discord mobile uses
4. Rebuild and reinstall

**"No quests found"**

- Make sure you have quests available in your Discord account
- Quests may be region-locked or account-gated
- Try opening the Quests tab in Discord manually first, then let the plugin run

**"Build failed"**

- Make sure you're using Bun, not npm/yarn
- Run `bun install` before `bun run build`
- Check that `@unbound-app/api` is resolvable

## Files

```
unbound-quest-completer/
├── manifest.json      # Addon manifest (edited by build)
├── package.json       # Node/Bun package config
├── rollup.config.mjs  # Rollup build config
├── tsconfig.json      # TypeScript config
├── bunfig.toml        # Bun config
├── src/
│   └── index.tsx      # Plugin source code
└── dist/              # Build output (created by `bun run build`)
    └── bundle.js      # Bundled plugin code
```

## Limitations

- Discord frequently changes internal module names. The plugin may break after Discord updates.
- Some quest types (achievements requiring server-side triggers) cannot be auto-completed.
- Console quests (Xbox/PlayStation) require linked accounts.
- Stream quests require an active stream.
- Use at your own risk — Discord may flag accounts that automate quest completion.
