![Torn Pricelist Compare](images/banner.png)

# Torn Pricelist Compare

A userscript for [Torn](https://www.torn.com) traders. Load any public [TornW3B](https://weav3r.dev) pricelist, see every buy price as a percentage of market value, and compare it with your own prices. Works on desktop and in Torn PDA.

- **Buy price in percent** for every item, with the median per category
- **Compare with your own list**, either from TornW3B or typed in by hand
- **Choose what the percentage is based on**: market value, bazaar average or lowest bazaar price
- **Favourites and history** for pricelists, plus favourite items and recent searches
- **Export and import** to use the same history and favourites on another device
- **Filters** for name, category, buy %, minimum value and who pays more
- **No API key required.** A Public key adds item categories and player names

## Installation

### Desktop

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open the [install link](https://raw.githubusercontent.com/st3elz/Torn-Pricelist-Compare/main/torn-pricelist-compare.user.js) and confirm.
3. Reload Torn. A round **%** button appears at the edge of the page.

In Chrome and other Chromium browsers, Tampermonkey may ask you to turn on "Allow User Scripts" in the extension's details before scripts can run.

### Torn PDA

1. Go to **Settings > Advanced Browser Settings > Manage Scripts**.
2. Tap **+** and paste this address:
   ```
   https://raw.githubusercontent.com/st3elz/Torn-Pricelist-Compare/main/torn-pricelist-compare.user.js
   ```
3. Open or reload a Torn page and tap the **%** button.

The first time you open the script, it asks whether it may use the API key from Torn PDA. The key adds item categories and player names. You can also continue without it and change your choice under **Settings**.

### Updates

The script manager and Torn PDA check this repository for new versions. In Torn PDA this only works if you added the script by its address, not by pasting the code.

See the [changelog](CHANGELOG.md) for what changed in each version.

## How to use it

### 1. Load a pricelist

Tap the **%** button, paste a pricelist link or a player ID, and tap **Load**. If you are on a player's profile, a button for that player appears automatically. You can drag the **%** button anywhere on the screen.

![Overview of the Compare tab with numbered markers](images/01-overview.png)

| No. | What it does |
| --- | --- |
| 1 | Accepts a player ID, a TornW3B pricelist link or a Torn profile link |
| 2 | Adds the pricelist to your favourites |
| 3 | Shows your own prices next to the loaded list |
| 4 | Searches items. The fields beside it filter by category, buy % and minimum value |
| 5 | Repeats one of your recent searches |
| 6 | Chooses the price that 100% stands for |
| 7 | Sums up the items currently shown |

**Refresh** fetches current prices. The star next to an item marks it as a favourite, and **Favourite items only** narrows the list to those.

### 2. Compare with your own prices

Tick **Compare with my list**. A green difference means the other list pays more than you do, a red one means you pay more. Use the **Comparison** filter to show only one side, or items that appear in just one of the lists.

![Comparison of two pricelists](images/02-compare-with-my-list.png)

### 3. Set up your own list

Open **My list** and pick a source:

- **My TornW3B list:** enter your player ID or let the script detect it from your API key. The list must be public.
- **Prices I enter myself:** write one entry per line.

![Entering your own prices](images/03-my-list.png)

| Entry | Meaning |
| --- | --- |
| `Xanax 830000` | Fixed price |
| `Feathery Hotel Coupon 13.4m` | Fixed price, `k`, `m` and `b` are supported |
| `Xanax 96%` | Percentage of the market value |
| `Plushie 102%` | Percentage for a whole category. Individual items take priority |

Your percentages always refer to the market value, even while bazaar prices are displayed.

### 4. Settings

Choose where market values come from and add an optional API key.

![Settings tab](images/04-settings.png)

| | TornW3B (default) | Torn API |
| --- | --- | --- |
| API key | Not needed | Public key |
| Prices | Market value, bazaar average, lowest bazaar | Market value |
| Flower and Plushie Set | TornW3B's value for the set, or the sum of the items | Sum of the items |

TornW3B lists the same value for both museum sets, which can differ from what the items cost one by one. Tick **Value Flower and Plushie Set as the sum of their items** if you prefer the item prices.

Without a key, the script only knows the categories of the museum set flowers and plushies.

### Use it on another device

The **Saved** tab holds your favourite pricelists and your history. To get the same lists on another device:

1. Open **Saved**, tap **Export** and then **Copy code**.
2. Send the code to your other device, for example in a message to yourself.
3. Open **Saved** there, tap **Import**, paste the code and tap **Import** below it.

![Saved tab with the export code](images/07-saved.png)

The import adds to what is already saved, so nothing is entered twice and your favourites are kept. The history holds the 25 most recent pricelists. The code contains only player IDs, names and times, never your API key. Your own prices, favourite items and settings are not included. The devices do not stay in sync, so export again when something changes.

### Info page

The **i** button at the top right shows the installed version, the author and a short changelog. Tap it again to go back.

![Info page with version, author and changelog](images/06-info.png)

### On mobile

On small screens the filters are tucked behind the **Filter** button.

![The script in a phone layout](images/05-torn-pda.png)

## API key and privacy

| | |
| --- | --- |
| **Data storage** | Only locally on your device: settings, your API key, your own prices, history, recent searches, favourites and cached prices |
| **Data sharing** | None. TornW3B receives requests for market values and for the player ID of a pricelist, never your key |
| **Purpose of use** | Fetch item categories and market values, show player names, detect your own player ID |
| **Key storage and sharing** | Only locally on your device, sent exclusively to api.torn.com |
| **Key access level** | Public (`torn: items`, `user: basic`) |

TornW3B has its own [Terms of Service](https://weav3r.dev/terms-of-service) and [Privacy Policy](https://weav3r.dev/privacy-policy).

## Torn's scripting rules

The script was written with [Torn's rules](https://www.torn.com/rules.php) in mind:

- It only uses data from the Torn API and the public TornW3B API. It makes no non-API requests to Torn and does not scrape pages.
- Requests only start when you trigger them. There is no background polling, and the script limits itself to 20 requests per minute.
- It performs no in-game actions. Nothing is bought, sold, clicked or filled in for you.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| "Player … has no public pricelist on TornW3B" | Check the ID. The player needs a public pricelist there. If the list was taken offline, the script also removes its saved copy |
| "… could not be refreshed, showing the copy loaded …" | TornW3B is unavailable or returned no prices. The script shows the last saved prices until new ones can be loaded |
| Percentages show "–" | The chosen source has no price for that item. Try **Market value** as the basis |
| "The API key is invalid" | Save a new key in **Settings**. A rejected key is not sent again |
| "The key is paused" or "access level … too low" | The script stops using that key. Fix it in Torn, then tap **I fixed it, allow this key again** in **Settings** |
| Most items show "No category" | Add a Public API key in **Settings**, then tap **Refresh** |
| The **%** button is missing | Check that the script is enabled and reload the page. It is hidden on attack pages |

## Limitations

- Bulk prices are shown below the item name but are not used for percentages or the comparison.
- Loyalty bonuses that some traders offer on TornW3B are not included.
- Amounts are whole dollars. `830.50` is read as `830`.

## Credits

Pricelists and bazaar prices are provided by [TornW3B](https://weav3r.dev) by Weav3r. This is an unofficial fan project and is not affiliated with Torn or TornW3B. The screenshots use made-up traders and buy prices.

Created by **St3elz**. Released under the [MIT License](LICENSE).
