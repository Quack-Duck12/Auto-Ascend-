/*******************************************************************************
 * AutoAscend.js
 *
 * A lightweight Cookie Clicker mod that automatically buys buildings/upgrades,
 * tracks Heavenly Chip gain, and ascends + reincarnates once a target HC goal
 * is reached. Structured to mirror AutoCookie.js (AC) so the two are easy to
 * read side by side. Vanilla Mod API only - no CCSE dependency.
 ******************************************************************************/
var AA = {
	'Cache': {},	// Temporary Storage
	'Display': {},	// Display Functions
	'Game': {},	// Copies of game functions and data
	'Settings': {},	// Settings
	'Buyer': {},	// Auto-buy logic
	'Ascension': {},	// Auto-ascend / reincarnate logic
	'Version': {	// Version Information
		'CC': '2.052',
		'AA': '0.1',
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
}

/*******************************************************************************
 * Buyer Module
 *
 * Upgrades are bought in the order they appear in Game.UpgradesInStore,
 * skipping toggle-pool upgrades (Elder Pledge, seasonal switches, etc.) since
 * those change game mechanics rather than just adding power and shouldn't be
 * bought blindly. Buildings are bought costliest-affordable-first. Both run
 * as bulk passes - repeating until nothing more is affordable - so a single
 * tick spends everything it can, instead of one purchase per tick.
 ******************************************************************************/
/**
 * Runs the upgrade buyer, then the building buyer.
 */
AA.Buyer.update = function() {
	AA.Buyer.buyUpgrades();
	AA.Buyer.buyBuildings();
}

/**
 * Buys every currently affordable, non-toggle upgrade, in store order,
 * repeating passes until one buys nothing more (bulk buy within the tick).
 * The scan restarts after each purchase since buying mutates UpgradesInStore.
 */
AA.Buyer.buyUpgrades = function() {
	var bought = true;
	var safety = 0;	// Guards against an unexpected infinite loop.

	while (bought && safety < 1000) {
		bought = false;
		for (var i = 0; i < Game.UpgradesInStore.length; i++) {
			var upgrade = Game.UpgradesInStore[i];
			if (upgrade.pool === 'toggle') continue;	// Skip toggle-type upgrades.
			if (upgrade.canBuy()) {
				upgrade.buy();
				bought = true;
				break;	// UpgradesInStore just mutated, restart the scan.
			}
		}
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
	var safety = 0;	// Guards against an unexpected infinite loop.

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
	if (AA.Cache.ascending) return;	// Already mid-ascension, don't retrigger.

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
 * Confirms reincarnation and clears the in-progress flag.
 */
AA.Ascension.reincarnate = function() {
	Game.Reincarnate(1);
	console.log(Game.resets);
	AA.Cache.ascending = false;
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
		listing.appendChild(AA.Display.addSlider(AA.Settings, 'Interval', 'How often Auto Ascend checks buildings/upgrades/goal.', 'ms', 250, 10000, 250, true));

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

/*******************************************************************************
 * Settings
 *
 * AA.Settings is loaded from save data as part of AA.load() and stringified
 * whenever the game is saved via AA.save().
 ******************************************************************************/
AA.Settings = {
	'enabled': 1,		// Master on/off switch.
	'autoBuy': 1,		// Whether to auto-buy buildings/upgrades.
	'autoAscend': 0,	// Whether to auto-ascend once the HC goal is met.
	'hcGoal': 1,		// Target Heavenly Chips to gain before ascending.
	'Interval': 2000,	// How often (ms) the logic loop runs.
	'S': 1,				// Whether Auto Ascend's settings are collapsed (0 = collapsed).
}

/*******************************************************************************
 * Register the mod with Cookie Clicker
 ******************************************************************************/
Game.registerMod('AutoAscend', AA);
