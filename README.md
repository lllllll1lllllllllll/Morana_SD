# Morana

A memory scanner and editor for single-player games on Steam Deck.

Morana is a [Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader) plugin that lets you find a value in a running game (health, money, ammo, a counter), change it, or freeze it.

> **Warning:** Morana is intended for offline, single-player games only. Using memory modification tools in online games may trigger anti-cheat systems and result in an account ban.

[Русская версия](README.ru.md)

## Features

- Scans every common value type in a single pass: int8, int16, int32, int64, float32, float64 (int8 is off by default).
- Narrow the results with each new value, step back with **Undo**, or start over with **Reset**.
- Up to six independent searches, switched with the rune buttons.
- Write a value to the selected addresses or to all of them at once. The game is paused while writing, so a "protective duplicate" address cannot revert the change between two writes.
- Freeze selected or all addresses so the game cannot change them.
- Detects the running game automatically and shows its cover art from the Steam library cache (works offline). Non-Steam shortcuts, such as emulators added by EmuDeck, are detected too. Switch process from the menu on the game card.
- Touch-first interface with a built-in number keypad. English and Russian, chosen by the Steam language.
- Scans can be cancelled at any time, and a memory cap keeps the plugin from using more than 512 MB for results.

## How to use

1. Start a single-player game, open the Decky Loader menu and choose **Morana**. The game is detected automatically.
2. Type the value you see in the game (or use **Keypad**) and tap **New search**.
3. Change the value in the game, type the new one and tap **Filter**. Repeat until only a few results remain (the list appears when 30 or fewer are left).
4. Tap result cards to select addresses. With nothing selected, actions apply to all results.
5. Enter the desired value and click **Write** to write it to the selected addresses. Click **Freeze** to write the value and prevent the game from changing it. Leave the field empty to freeze the selected addresses at their current values.

## Screenshots
<table>
  <tr>
    <td><img width="100%" src="screenshots/MAIN@gamescope1.png" alt="Main interface"></td>
    <td><img width="100%" src="screenshots/SELECT,FREEZE@gamescope2.png" alt="Value select and freeze"></td>
  </tr>
</table>

## Limitations

- Morana needs root (declared in `plugin.json`) to read the memory of another process.
- The first scan of a large game takes several seconds, and the game is paused for its duration.
- There is no "unknown initial value" search.
- Emulators: values are found as usual when the emulated system stores data little-endian. Big-endian systems (GameCube, Wii, PS3) are not supported yet.
- Games with anti-cheat or server-side checks are not supported.
- Tested with the stock Steam UI and the CSS Loader theme Float v1.0.5. Other themes may look different.

## How it works

The Python backend (standard library only) finds the game process, reads `/proc/<pid>/mem` and writes values back to it. The interface is a React plugin built with `@decky/ui`. No code from other memory scanners is used.

## Installation

1. Download `Morana.zip` from the [Releases](../../releases) page.
2. In Decky Loader, open Settings and turn on **Developer mode**.
3. Open **Developer**, choose **Install plugin from ZIP** and select `Morana.zip`.

For testing without a ZIP, copy the `Morana` folder from `out/` to `~/homebrew/plugins/` and restart Decky Loader:

```
sudo cp -r out/Morana ~/homebrew/plugins/
sudo systemctl restart plugin_loader
```

## Building

Requirements: Node.js 18 or later and pnpm 9.

```
npm i -g pnpm@9
pnpm install
pnpm build
```

Package the plugin.

On Windows:

```
powershell -ExecutionPolicy Bypass -File pack.ps1
```

On Linux or macOS:

```
mkdir -p out/Morana
cp -r dist main.py engine.py plugin.json package.json LICENSE out/Morana
(cd out && zip -r Morana.zip Morana)
```

The archive is created at `out/Morana.zip`.

## Reporting problems

Open an issue and include the game, your SteamOS version, the CSS Loader theme (if any), a screenshot, and the logs from `~/homebrew/logs/Morana/`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) 

## Acknowledgements

Inspired by Memory Deck, Reroll, and by Cheat Engine.

## License

Morana is distributed under the MIT License. See [LICENSE](LICENSE) for details.
