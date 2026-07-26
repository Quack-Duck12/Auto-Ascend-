/*******************************************************************************
 * AutoAscend.js
 *
 *
 * A lightweight Cookie Clicker mod that automatically buys buildings/upgrades,
 * tracks Heavenly Chip gain, ascends + reincarnates once a target HC goal
 * is reached, levels/auras the dragon, and configures the Pantheon. Structured
 * to mirror AutoCookie.js (AC) so the two are easy to read side by side.
 * Vanilla Mod API only - no CCSE dependency.
 ******************************************************************************/
var AA = {
    'Cache': {},    // Temporary Storage
    'Display': {},  // Display Functions
    'Game': {}, // Copies of game functions and data
    'Settings': {}, // Settings
    'Buyer': {},    // Auto-buy logic
    'Ascension': {},    // Auto-ascend / reincarnate logic
    'Dragon': {},   // Auto-level / auto-aura logic
    'Pantheon': {}, // Auto Pantheon logic
    'Version': {    // Version Information
        'CC': '2.052',
        'AA': '0.2',
    }
}

AA.Version.Full = AA.Version.CC + ' / ' + AA.Version.AA;

/*******************************************************************************
 * Cookie Clicker Modding Functions
 *
 * Functions called by Cookie Clicker as part of its Modding API.
 ******************************************************************************/
/**
 * Called by Cookie Clicker to initialize Auto Ascend. Loads default settings
 * if no save data has been loaded, hooks into the Options menu, and starts
 * the logic loop.
 */
AA.init = function() {
    AA.Cache.loaded = false;

    setTimeout(function() {
        // If Auto Ascend's save data hasn't been loaded by now, fall back to defaults.
        if (!AA.Cache.loaded) {AA.load(false)};

        // Inject into the Options menu the same way AutoCookie does.
        AA.Game.UpdateMenu = Game.UpdateMenu;
        Game.UpdateMenu = function() {
            AA.Game.UpdateMenu();
            AA.Display.UpdateMenu();
        }

        // Start the main logic loop.
        AA.Cache.logicIntvl = setInterval(AA.logicTick, AA.Settings.Interval);

        // Notify the player that Auto Ascend has loaded.
        if (Game.prefs.popups) {Game.Popup('Auto Ascend ' + AA.Version.Full + ' loaded.')} else {Game.Notify('Auto Ascend ' + AA.Version.Full + ' loaded.', '', '', 1, 1)}
    }, 500);
}

/**
 * Returns a stringified JSON containing AA.Settings.
 * @returns {string}
 */
AA.save = function() {
    return JSON.stringify(AA.Settings);
}

/**
 * Loads AA.Settings from the provided save data, restarting the logic loop
 * with the restored interval.
 * @param {string} saveStr - A stringified JSON containing AA.Settings.
 */
AA.load = function(saveStr) {
    AA.Cache.loaded = true;

    if (saveStr) {try {
        var saveData = JSON.parse(saveStr);
        for (var setting in saveData) {
            if (AA.Settings.hasOwnProperty(setting)) {
                AA.Settings[setting] = saveData[setting];
            }
        }
    } catch(err) {
        console.error(err);
        console.log('Save Data: ' + saveStr);
        AA.errorNotify('Your save data could not be loaded due to an error. Your raw save data has been logged on your browser\'s javascript console.');
    }}

    // Restart the logic loop with the (possibly restored) interval.
    clearInterval(AA.Cache.logicIntvl);
    AA.Cache.logicIntvl = setInterval(AA.logicTick, AA.Settings.Interval);
}

/*******************************************************************************
 * Auto Ascend's Other Functions
 ******************************************************************************/
/**
 * Notifies the player that an error in Auto Ascend has occurred.
 * @param {string} errorMessage - The error message to be displayed.
 */
AA.errorNotify = function(errorMessage) {
    if (Game.prefs.popups) {
        Game.Popup('Auto Ascend ' + AA.Version.Full + ' Error. ' + errorMessage)
    } else {
        Game.Notify('Auto Ascend ' + AA.Version.Full + ' Error', errorMessage)
    }
}

/**
 * The main logic loop. Called at AA.Settings.Interval by AA.Cache.logicIntvl.
 */
AA.logicTick = function() {
    if (!AA.Settings.enabled) return;

    if (AA.Settings.autoBuy) AA.Buyer.update();
    if (AA.Settings.autoAscend) AA.Ascension.update();
    if (AA.Settings.autoDragon) AA.Dragon.update();
    if (AA.Settings.autoPantheon) AA.Pantheon.update();
}

/*******************************************************************************
 * Buyer Module
 *
 * Upgrades are bought in the order they appear in Game.UpgradesInStore,
 * skipping toggle-pool upgrades (Elder Pledge, seasonal switches, etc.) since
 * those change game mechanics rather than just adding power and shouldn't be
 * bought blindly. Within the non-toggle set, "priority" upgrades - flat cookie
 * production multipliers (pool 'cookie': Plain cookies, Sugar cookies, and
 * the rest of the flavored-cookie line) and kitten upgrades (flagged via
 * .kitten, which boost CpS based on Milk) - are bought before anything else
 * on alternating ticks (see AA.Buyer.buyUpgrades), since they're cheap,
 * permanent, global multipliers rather than tied to one building. Buildings
 * are bought costliest-affordable-first. Both run as bulk passes - repeating
 * until nothing more is affordable - so a single tick spends everything it
 * can, instead of one purchase per tick.
 ******************************************************************************/
/**
 * Runs the upgrade buyer, then the building buyer.
 */
AA.Buyer.update = function() {
    AA.Buyer.buyUpgrades();
    AA.Buyer.buyBuildings();
}

/**
 * Returns true for upgrades that should be bought ahead of everything else
 * in the store: flat cookie-production-multiplier upgrades (pool 'cookie',
 * e.g. the flavored-cookie line) and kitten upgrades (flagged via .kitten).
 * Both are permanent global CpS multipliers rather than tied to a single
 * building, so grabbing them first tends to compound the most value.
 * @param {Object} upgrade - An entry from Game.UpgradesInStore.
 * @returns {boolean}
 */
AA.Buyer.isPriorityUpgrade = function(upgrade) {
    return upgrade.pool === 'cookie' || !!upgrade.kitten;
}

/**
 * Buys upgrades. If the player owns the heavenly upgrade "Inspired
 * checklist", this defers entirely to the game's own Game.storeBuyAll(),
 * which instantly purchases every affordable, non-toggle, non-tech,
 * non-vaulted upgrade in store order (cheapest first) - exactly what a
 * manual loop here would do, but native, and it respects the player's
 * Vault (upgrades shift-clicked into the vault in the store are skipped),
 * which is a cleaner way to hold a specific upgrade back than trying to
 * approximate that with a priority list.
 *
 * Before "Inspired checklist" is unlocked (it costs 900,000 heavenly
 * chips), Game.storeBuyAll() is a no-op, so we fall back to the manual
 * bulk-buy below: repeating passes until nothing more is affordable,
 * alternating between two modes on every single purchase (not once per
 * tick) so a tight-cookie tick still interleaves priority and normal picks
 * instead of one mode monopolizing that tick's whole cookie balance:
 *   - "priority" mode: look for an affordable priority upgrade (cookie/
 *     kitten, see AA.Buyer.isPriorityUpgrade) in store order first; only if
 *     none are affordable does it fall back to the next affordable
 *     non-toggle upgrade of any kind.
 *   - "normal" mode: just buy the next affordable non-toggle upgrade in
 *     store order, priority or not, exactly as if AA.Buyer.isPriorityUpgrade
 *     didn't exist.
 * The scan restarts after each purchase since buying mutates UpgradesInStore.
 */
AA.Buyer.buyUpgrades = function() {
    if (Game.Has('Inspired checklist')) {
        // Native bulk-buy: instantly purchases everything affordable and
        // unvaulted, in store order, in a single call. Nothing left for us
        // to do here - and it already respects the player's Vault, so a
        // priority upgrade the player wants held back can just be vaulted
        // (Shift-click it in the store) instead of us guessing at priority.
        Game.storeBuyAll();
        return;
    }

    var bought = true;
    var safety = 0; // Guards against an unexpected infinite loop.

    while (bought && safety < 1000) {
        bought = false;
        var priorityMode = AA.Cache.buyUpgradesPriorityTurn;

        // Priority-mode step: priority upgrades (cookie production /
        // kitten) only.
        if (priorityMode) {
            for (var i = 0; i < Game.UpgradesInStore.length; i++) {
                var upgrade = Game.UpgradesInStore[i];
                if (upgrade.pool === 'toggle') continue;
                if (!AA.Buyer.isPriorityUpgrade(upgrade)) continue;
                if (upgrade.canBuy()) {
                    upgrade.buy();
                    bought = true;
                    break;  // UpgradesInStore just mutated, restart the scan.
                }
            }
        }

        // Normal-mode step: always runs this when priorityMode is false;
        // priority mode only falls back to it when no priority upgrade was
        // affordable. Buys the next affordable non-toggle upgrade, in store
        // order, regardless of priority status.
        if (!bought) {
            for (var j = 0; j < Game.UpgradesInStore.length; j++) {
                var fallbackUpgrade = Game.UpgradesInStore[j];
                if (fallbackUpgrade.pool === 'toggle') continue;
                if (fallbackUpgrade.canBuy()) {
                    fallbackUpgrade.buy();
                    bought = true;
                    break;
                }
            }
        }

        // Flip for the next purchase, whether or not this one succeeded, so
        // a tick that can only afford one purchase still alternates which
        // mode gets first look next tick instead of always favoring one.
        AA.Cache.buyUpgradesPriorityTurn = !priorityMode;

        safety++;
    }
}

/**
 * Repeatedly buys the single most expensive affordable building, re-checking
 * affordability after each purchase, until nothing more can be bought this
 * tick (bulk buy). Costliest-first means cash keeps flowing to the most
 * impactful building available rather than trickling into whatever's cheapest.
 */
AA.Buyer.buyBuildings = function() {
    var bought = true;
    var safety = 0; // Guards against an unexpected infinite loop.

    while (bought && safety < 1000) {
        bought = false;
        var affordable = Game.ObjectsById.filter(function(building) {
            return Game.cookies >= building.price;
        });
        if (affordable.length) {
            affordable.sort(function(a, b) {return b.price - a.price});
            affordable[0].buy(1);
            bought = true;
        }
        safety++;
    }
}

/*******************************************************************************
 * Ascension Module
 ******************************************************************************/
/**
 * Checks whether the configured Heavenly Chip goal has been reached and,
 * if so, kicks off ascension + reincarnation.
 */
AA.Ascension.update = function() {
    if (AA.Cache.ascending) return; // Already mid-ascension, don't retrigger.

    var gain = AA.Ascension.calcHCGain();
    if (gain >= AA.Settings.hcGoal) {
        AA.Ascension.ascend();
    }
}

/**
 * Calculates the Heavenly Chips that would be gained from ascending right now.
 * Mirrors the game's own Game.EarnHeavenlyChips() math exactly: prestige is
 * based on cookiesReset (cookies forfeited in past ascensions) PLUS
 * cookiesEarned this run, not cookiesEarned alone.
 * @returns {number}
 */
AA.Ascension.calcHCGain = function() {
    return Math.floor(Game.HowMuchPrestige(Game.cookiesReset + Game.cookiesEarned)) - Game.prestige;
}

/**
 * Triggers the ascend animation, then waits for it to actually finish before
 * reincarnating. Game.Ascend(1) doesn't convert cookies immediately - it
 * plays a multi-second animation (Game.AscendDuration, ~5s at default fps)
 * and only flips Game.OnAscend to 1 once that's done and the heavenly chips
 * have actually been earned. Reincarnating before that point (e.g. after a
 * fixed short delay) fires mid-animation and silently fails to ascend, which
 * is why a flat timeout isn't reliable here - we poll the real game state
 * instead.
 */
AA.Ascension.ascend = function() {
    AA.Cache.ascending = true;
    Game.Ascend(1);
    AA.Ascension.waitForAscendScreen(0);
}

/**
 * Polls until the ascend screen is actually open (Game.OnAscend===1), then
 * reincarnates shortly after. Capped at ~150 attempts (30s at 200ms/attempt)
 * as a safety net in case something prevents the ascend screen from opening.
 * @param {number} attempts - How many times we've polled so far.
 */
AA.Ascension.waitForAscendScreen = function(attempts) {
    if (Game.OnAscend) {
        setTimeout(AA.Ascension.reincarnate, 500);
    } else if (attempts < 150) {
        setTimeout(function() {AA.Ascension.waitForAscendScreen(attempts + 1)}, 200);
    } else {
        AA.errorNotify('Timed out waiting for the ascend screen to open; skipped auto-reincarnate this cycle.');
        AA.Cache.ascending = false;
    }
}

/**
 * Confirms reincarnation and clears the in-progress flag. Also clears the
 * "auras already set" cache, since a fresh ascension can change what dragon
 * levels/auras are available or desired.
 */
AA.Ascension.reincarnate = function() {
    Game.Reincarnate(1);
    console.log(Game.resets);
    AA.Cache.ascending = false;
    AA.Cache.aurasSet = false;
}

/*******************************************************************************
 * Dragon Module
 *
 * Levels the dragon up to a target level via the game's own gate
 * (Game.UpgradeDragon(), which checks/consumes the sacrifice itself, so
 * there's nothing to "afford-check" here beyond calling it and seeing if it
 * returns true), then assigns a primary/secondary aura once by name lookup
 * (auras can be added/reordered by game updates, so we resolve by name
 * instead of hardcoding an ID). Runs at most one dragon action per tick,
 * same cadence as the rest of the mod - there's no bulk-buy equivalent here
 * since leveling the dragon is comparatively rare/slow.
 ******************************************************************************/
/**
 * Advances the dragon one level per tick (if below the target level and
 * affordable), otherwise assigns the configured auras once per ascension.
 */
AA.Dragon.update = function() {
    if (!Game.dragonLevel && Game.dragonLevel !== 0) return;    // Dragon not unlocked yet.

    if (Game.dragonLevel < AA.Settings.dragonTargetLevel) {
        Game.UpgradeDragon();   // No-op / returns false if not affordable yet.
        return;
    }

    if (!AA.Cache.aurasSet) AA.Dragon.setAuras();
}

/**
 * Looks up an aura's ID by its display name. Game.dragonAuras is a plain
 * object keyed by aura ID (not a real Array), so it has no .findIndex() -
 * we walk Object.keys() instead, which works whether dragonAuras happens to
 * be an object or an array.
 * @param {string} name - The aura's exact display name (e.g. "Breath of Milk").
 * @returns {number} The aura ID, or -1 if not found.
 */
AA.Dragon.auraIdByName = function(name) {
    if (!name) return -1;
    var keys = Object.keys(Game.dragonAuras);
    for (var i = 0; i < keys.length; i++) {
        if (Game.dragonAuras[keys[i]].name === name) return Number(keys[i]);
    }
    return -1;
}

/**
 * Assigns the configured primary/secondary auras by name, once the target
 * dragon level has been reached. If AA.Settings.dragonFreeAuras is on,
 * assigns directly (bypassing the normal Heavenly Chip switching cost) via
 * Game.UpdateDragon(); otherwise uses Game.SetDragonAura() so the switch
 * behaves - and costs - exactly like clicking it in the UI. Either way this
 * only runs once per ascension (AA.Cache.aurasSet), since re-running it
 * every tick would otherwise repeatedly pay the switching cost with the
 * costed path.
 */
AA.Dragon.setAuras = function() {
    var primaryId = AA.Dragon.auraIdByName(AA.Settings.dragonAura1);
    var secondaryId = AA.Dragon.auraIdByName(AA.Settings.dragonAura2);

    if (primaryId === -1 && AA.Settings.dragonAura1) {
        AA.errorNotify('Primary aura "' + AA.Settings.dragonAura1 + '" was not found. Check the spelling in Auto Ascend\'s settings.');
    }
    if (secondaryId === -1 && AA.Settings.dragonAura2) {
        AA.errorNotify('Secondary aura "' + AA.Settings.dragonAura2 + '" was not found. Check the spelling in Auto Ascend\'s settings.');
    }

    if (AA.Settings.dragonFreeAuras) {
        // Plain property assignment - the game reads dragonAura/dragonAura2
        // directly wherever their effects are calculated, so there's no
        // separate "apply"/"update" call needed (and no such function exists
        // in this version's API; an earlier attempt to call one was wrong).
        if (primaryId !== -1) Game.dragonAura = primaryId;
        if (secondaryId !== -1) Game.dragonAura2 = secondaryId;
    } else {
        if (primaryId !== -1) Game.SetDragonAura(primaryId, 0);
        if (secondaryId !== -1) Game.SetDragonAura(secondaryId, 1);
    }

    AA.Cache.aurasSet = true;
}

/*******************************************************************************
 * Pantheon Module
 *
 * Configures the Temple's Pantheon minigame via its supported API
 * (minigame.slotGod()) rather than writing to minigame.slot directly.
 * slotGod() updates each god's own .slot property, consumes a worship swap,
 * and refreshes the Pantheon UI - a raw array assignment does none of that
 * and leaves the game state inconsistent. Only runs once the minigame has
 * loaded and a full set of 3 swaps is available (typically true right after
 * reincarnating), and only spends swaps when the current slots don't already
 * match the desired configuration.
 ******************************************************************************/
/**
 * Slots the configured gods into the Pantheon if the minigame is loaded,
 * swaps are available, and the desired configuration isn't already active.
 */
AA.Pantheon.update = function() {
    var minigame = Game.Objects['Temple'] && Game.Objects['Temple'].minigame;
    if (!minigame) return;  // Temple/Pantheon minigame not loaded yet.

    if (minigame.swaps < 3) return; // Not enough swaps to safely reconfigure.

    if (AA.Pantheon.isConfigured(minigame)) return;

    AA.Pantheon.slotGods(minigame);
}

/**
 * Checks whether the Pantheon's current slots (minigame.slot, an array of
 * numeric IDs indexing into minigame.godsById) already match the configured
 * god names, to avoid spending swaps redundantly.
 * @param {Object} minigame - Game.Objects['Temple'].minigame.
 * @returns {boolean}
 */
AA.Pantheon.isConfigured = function(minigame) {
    var desired = [AA.Settings.pantheonSlot1, AA.Settings.pantheonSlot2, AA.Settings.pantheonSlot3];

    for (var i = 0; i < 3; i++) {
        if (!desired[i]) continue;  // No god configured for this slot; don't require a match.

        var wantedId = AA.Pantheon.idByName(minigame, desired[i]);
        if (wantedId === -1) continue;  // Unresolvable name; isConfigured can't judge this slot either way.
        if (minigame.slot[i] !== wantedId) return false;
    }
    return true;
}

/**
 * Looks up each configured god by name and slots it into its corresponding
 * Pantheon position via the game's own slotGod() API, which handles
 * swap-consumption itself. slotGod() alone doesn't run the same refresh
 * pipeline as manually dragging a god (the Pantheon panel, calculated CpS,
 * and other menus can end up stale), so we reproduce that refresh
 * explicitly afterwards.
 * @param {Object} minigame - Game.Objects['Temple'].minigame.
 */
AA.Pantheon.slotGods = function(minigame) {
    var desired = [AA.Settings.pantheonSlot1, AA.Settings.pantheonSlot2, AA.Settings.pantheonSlot3];

    for (var i = 0; i < 3; i++) {
        var name = desired[i];
        if (!name) continue;    // No god configured for this slot; leave as-is.

        var god = AA.Pantheon.godByName(minigame, name);
        if (god) {
            minigame.slotGod(god, i);
        } else {
            AA.errorNotify('Pantheon god "' + name + '" was not found. Check the spelling in Auto Ascend\'s settings.');
        }
    }

    // Reproduce the refresh pipeline a manual drag-and-drop would trigger:
    // re-run the minigame's own logic/draw, recalculate CpS with the new
    // god effects applied, and refresh the game's menus/tooltips.
    if (minigame.logic) minigame.logic();
    if (minigame.draw) minigame.draw();
    Game.CalculateGains();
    Game.UpdateMenu();
}

/**
 * Looks up a god object from minigame.godsById by name. Display names are
 * full titles (e.g. "Mokalsium, Mother Spirit"), so this matches on the
 * short name (e.g. "Mokalsium") appearing at the start of the title,
 * case-insensitively, rather than requiring an exact match against the
 * full title.
 * @param {Object} minigame - Game.Objects['Temple'].minigame.
 * @param {string} name - The god's short name (e.g. "Mokalsium") or full title.
 * @returns {Object|null}
 */
AA.Pantheon.godByName = function(minigame, name) {
    if (!name) return null;
    var lname = name.toLowerCase();
    for (var i = 0; i < minigame.godsById.length; i++) {
        if (minigame.godsById[i].name.toLowerCase().indexOf(lname) === 0) return minigame.godsById[i];
    }
    return null;
}

/**
 * Resolves a god name to its numeric ID (its index within minigame.godsById,
 * which is what minigame.slot stores) via AA.Pantheon.godByName().
 * @param {Object} minigame - Game.Objects['Temple'].minigame.
 * @param {string} name - The god's short name or full title.
 * @returns {number} The god's ID, or -1 if not found.
 */
AA.Pantheon.idByName = function(minigame, name) {
    var god = AA.Pantheon.godByName(minigame, name);
    return god ? minigame.godsById.indexOf(god) : -1;
}

/*******************************************************************************
 * Display
 ******************************************************************************/
/**
 * Calls the appropriate function to update Auto Ascend's portion of the menu.
 */
AA.Display.UpdateMenu = function() {
    if (Game.onMenu === 'prefs') {
        AA.Display.addOptionsMenu();
    }
}

/**
 * Adds an HTML fragment containing Auto Ascend's settings to the end of the
 * Options menu, matching AutoCookie's visual style.
 */
AA.Display.addOptionsMenu = function() {
    var frag = document.createDocumentFragment();

    var titleDiv = document.createElement('div');
    titleDiv.className = 'title';
    titleDiv.style.color = 'gold';
    titleDiv.textContent = 'Auto Ascend Settings ';
    titleDiv.appendChild(AA.Display.addCollapseButton(AA.Settings, 'S'));
    frag.appendChild(titleDiv);

    if (AA.Settings.S) {
        var versionDiv = document.createElement('div');
        versionDiv.className = 'listing';
        versionDiv.textContent = 'Version: ' + AA.Version.Full;
        frag.appendChild(versionDiv);

        var listing = document.createElement('div');
        listing.className = 'listing';

        listing.appendChild(AA.Display.addSwitch(AA.Settings, 'enabled', 'Auto Ascend Enabled', ['Disabled', 'Enabled'], true));
        listing.appendChild(AA.Display.addSwitch(AA.Settings, 'autoBuy', 'Automatically buy buildings and upgrades.', ['Auto Buy Off', 'Auto Buy On'], true));
        listing.appendChild(AA.Display.addSwitch(AA.Settings, 'autoAscend', 'Automatically ascend and reincarnate once the Heavenly Chip goal below is reached.', ['Auto Ascend Off', 'Auto Ascend On'], true));
        listing.appendChild(AA.Display.addSlider(AA.Settings, 'hcGoal', 'Target Heavenly Chips to gain before ascending.', 'HC', 0, 1000, 1));
        listing.appendChild(AA.Display.addSlider(AA.Settings, 'Interval', 'How often Auto Ascend checks buildings/upgrades/goal.', 'ms', 50, 10000, 50, true));

        listing.appendChild(AA.Display.addSwitch(AA.Settings, 'autoDragon', 'Automatically level the dragon and assign auras.', ['Auto Dragon Off', 'Auto Dragon On'], true));
        listing.appendChild(AA.Display.addSlider(AA.Settings, 'dragonTargetLevel', 'Target dragon level to reach before assigning auras.', 'lvl', 0, (Game.dragonLevels ? Game.dragonLevels.length - 1 : 25), 1));
        listing.appendChild(AA.Display.addSwitch(AA.Settings, 'dragonFreeAuras', 'Assign auras directly (skip the Heavenly Chip switching cost).', ['Costed Switch', 'Free Switch'], false));
        listing.appendChild(AA.Display.addTextInput(AA.Settings, 'dragonAura1', 'Primary aura name (e.g. Breath of Milk).'));
        listing.appendChild(AA.Display.addTextInput(AA.Settings, 'dragonAura2', 'Secondary aura name (e.g. Dragon\'s Fortune).'));

        listing.appendChild(AA.Display.addSwitch(AA.Settings, 'autoPantheon', 'Automatically configure the Pantheon.', ['Auto Pantheon Off', 'Auto Pantheon On'], true));
        listing.appendChild(AA.Display.addTextInput(AA.Settings, 'pantheonSlot1', 'Pantheon slot 1 god name (e.g. Mokalsium).'));
        listing.appendChild(AA.Display.addTextInput(AA.Settings, 'pantheonSlot2', 'Pantheon slot 2 god name (e.g. Holobore).'));
        listing.appendChild(AA.Display.addTextInput(AA.Settings, 'pantheonSlot3', 'Pantheon slot 3 god name (e.g. Jeremy).'));

        frag.appendChild(listing);
    }

    var subsection = l('menu').lastChild;
    subsection.insertBefore(frag, subsection.childNodes[subsection.childNodes.length - 1]);
}

/**
 * Returns a <span> with a -/+ button that toggles an object's property
 * between 0 and 1. Styled to match AutoCookie/Cookie Monster's collapse buttons.
 * @param {Object} settingObject - The object containing the setting.
 * @param {string} setting - The property of the object that holds the setting.
 * @returns {HTMLElement}
 */
AA.Display.addCollapseButton = function(settingObject, setting) {
    var span = document.createElement('span');
    span.style.cursor = 'pointer';
    span.style.display = 'inline-block';
    span.style.height = '14px';
    span.style.width = '14px';
    span.style.borderRadius = '7px';
    span.style.textAlign = 'center';
    span.style.backgroundColor = 'rgb(192, 192, 192)';
    span.style.color = 'black';
    span.style.fontSize = '13px';
    span.style.verticalAlign = 'middle';
    span.textContent = settingObject[setting] ? '-' : '+';
    span.onclick = function() {settingObject[setting]++; settingObject[setting] %= 2; Game.UpdateMenu();};

    return span;
}

/**
 * Returns a fragment containing a toggle switch bound to AA.Settings[key].
 * @param {Object} obj - The object holding the setting (AA.Settings).
 * @param {string} key - The property name being toggled.
 * @param {string} desc - Description shown next to the switch.
 * @param {Array} switchVals - Two labels, [off, on].
 * @param {boolean} zeroOff - Whether a value of 0 should render as "off" styling.
 * @returns {DocumentFragment}
 */
AA.Display.addSwitch = function(obj, key, desc, switchVals, zeroOff) {
    var frag = document.createDocumentFragment();

    var a = document.createElement('a');
    a.className = (!obj[key] && zeroOff) ? 'option off' : 'option';
    a.textContent = switchVals[obj[key]];
    a.id = 'AA ' + key + ' Switch';
    a.onclick = function() {
        obj[key] = obj[key] ? 0 : 1;
        l('AA ' + key + ' Switch').textContent = switchVals[obj[key]];
        l('AA ' + key + ' Switch').className = (!obj[key] && zeroOff) ? 'option off' : 'option';
        PlaySound('snd/tick.mp3');
    }
    frag.appendChild(a);

    var label = document.createElement('label');
    label.textContent = desc;
    frag.appendChild(label);
    frag.appendChild(document.createElement('br'));

    return frag;
}

/**
 * Returns a fragment containing a slider bound to AA.Settings[key].
 * @param {Object} obj - The object holding the setting (AA.Settings).
 * @param {string} key - The property name being adjusted.
 * @param {string} desc - Description shown below the slider.
 * @param {string} units - Units label shown next to the value.
 * @param {number} min
 * @param {number} max
 * @param {number} step
 * @param {boolean} [restartLoop=false] - If true, restarts the logic loop when released.
 * @returns {DocumentFragment}
 */
AA.Display.addSlider = function(obj, key, desc, units, min, max, step, restartLoop) {
    var frag = document.createDocumentFragment();

    var div = document.createElement('div');
    div.className = 'sliderBox';

    var sliderTitle = document.createElement('div');
    sliderTitle.style.cssFloat = 'left';
    sliderTitle.textContent = key;
    div.appendChild(sliderTitle);

    var sliderValue = document.createElement('div');
    sliderValue.style.cssFloat = 'right';
    sliderValue.textContent = obj[key] + ' ' + units;
    sliderValue.id = 'AA ' + key + ' Slider Value';
    div.appendChild(sliderValue);

    var slider = document.createElement('input');
    slider.className = 'slider';
    slider.style.clear = 'both';
    slider.type = 'range';
    slider.min = min;
    slider.max = max;
    slider.step = step;
    slider.value = obj[key];
    slider.id = 'AA ' + key + ' Slider';
    slider.oninput = function() {
        obj[key] = 1 * l('AA ' + key + ' Slider').value;
        l('AA ' + key + ' Slider Value').textContent = obj[key] + ' ' + units;
    }
    slider.onmouseup = function() {
        PlaySound('snd/tick.mp3');
        if (restartLoop) {
            clearInterval(AA.Cache.logicIntvl);
            AA.Cache.logicIntvl = setInterval(AA.logicTick, AA.Settings.Interval);
        }
    }
    div.appendChild(slider);

    frag.appendChild(div);

    var label = document.createElement('label');
    label.textContent = desc;
    frag.appendChild(label);
    frag.appendChild(document.createElement('br'));

    return frag;
}

/**
 * Returns a fragment containing a free-text input bound to AA.Settings[key].
 * Used for settings a slider/switch can't express, like aura or god names.
 * Commits the value on blur/Enter rather than on every keystroke, both to
 * avoid spamming re-renders and because a partially-typed name shouldn't be
 * looked up mid-type.
 * @param {Object} obj - The object holding the setting (AA.Settings).
 * @param {string} key - The property name being edited.
 * @param {string} desc - Description shown below the input.
 * @returns {DocumentFragment}
 */
AA.Display.addTextInput = function(obj, key, desc) {
    var frag = document.createDocumentFragment();

    var input = document.createElement('input');
    input.type = 'text';
    input.value = obj[key] || '';
    input.id = 'AA ' + key + ' Input';
    input.style.width = '180px';
    input.style.margin = '4px 0';
    var commit = function() {
        obj[key] = l('AA ' + key + ' Input').value;
        AA.Cache.aurasSet = false;  // A changed aura/god name should be re-applied.
        PlaySound('snd/tick.mp3');
    }
    input.onblur = commit;
    input.onkeydown = function(e) {if (e.key === 'Enter') {commit(); input.blur();}};
    frag.appendChild(input);
    frag.appendChild(document.createElement('br'));

    var label = document.createElement('label');
    label.textContent = desc;
    frag.appendChild(label);
    frag.appendChild(document.createElement('br'));

    return frag;
}

/*******************************************************************************
 * Settings
 *
 * AA.Settings is loaded from save data as part of AA.load() and stringified
 * whenever the game is saved via AA.save().
 ******************************************************************************/
AA.Settings = {
    'enabled': 1,       // Master on/off switch.
    'autoBuy': 1,       // Whether to auto-buy buildings/upgrades.
    'autoAscend': 0,    // Whether to auto-ascend once the HC goal is met.
    'hcGoal': 1,        // Target Heavenly Chips to gain before ascending.
    'Interval': 2000,   // How often (ms) the logic loop runs.
    'autoDragon': 0,    // Whether to auto-level the dragon and assign auras.
    'dragonTargetLevel': 5, // Dragon level to reach before assigning auras.
    'dragonFreeAuras': 1,   // Whether to bypass the HC cost when assigning auras.
                        // Defaults on: the costed path (Game.SetDragonAura) pops
                        // an in-game confirmation dialog that automation can't
                        // click through, so free assignment is the only option
                        // that works unattended.
    'dragonAura1': 'Breath of Milk',    // Primary aura name to assign by.
    'dragonAura2': '',  // Secondary aura name to assign by.
    'autoPantheon': 0,  // Whether to auto-configure the Pantheon.
    'pantheonSlot1': 'Mokalsium',       // God name for Pantheon slot 1.
    'pantheonSlot2': 'Holobore',        // God name for Pantheon slot 2.
    'pantheonSlot3': 'Jeremy',          // God name for Pantheon slot 3.
    'S': 1,             // Whether Auto Ascend's settings are collapsed (0 = collapsed).
}

/*******************************************************************************
 * Register the mod with Cookie Clicker
 ******************************************************************************/
Game.registerMod('AutoAscend', AA);
