import assert from "node:assert/strict";
import test from "node:test";
import { ArmoryError } from "../src/features/forever/forever-armory";
import { parseWowheadEffects, withWowheadEffects } from "../src/features/forever/forever-wowhead";

// Trimmed from nether.wowhead.com/forever/tooltip/item/14152 and /226975 as served on 5 December 2026.
const robe = {
  name: "Robe of the Archmage", quality: 4,
  tooltip: "<table><tr><td><!--nstart--><b class=\"q4\">Robe of the Archmage</b><!--nend--><br>Binds when picked up"
    + "<br><span><!--stat5-->+12 Intellect</span><br>Durability 100 / 100</td></tr></table><table><tr><td>Requires Level <!--rlvl-->57<br>"
    + "<!--rr--><span class=\"q2\">Equip: Improves your chance to get a critical strike by 1.0%.</span><br>"
    + "<span class=\"q2\">Equip: Increases damage and healing done by magical spells and effects by up to <span><!--rtg41-->40</span>.</span><br><br>"
    + "<!--useText:0:3--><span id=\"useText3\" class=\"q2\">Use: <!--useEffect:0:3--><a href=\"/forever/spell=18385/replenish-mana\" class=\"q2\">"
    + "Restores 375 to 625 mana.</a> (5 Min Cooldown)<!--useEffect:3--></span><!--useText:3--><!--itemEffects:1--><br>"
    + "<div class=\"whtt-sellprice\">Sell Price: <span class=\"moneygold\">2</span></div></td></tr></table>",
};
const gauntlets = {
  name: "Soulforge Gauntlets",
  tooltip: "<table><tr><td><span class=\"q2\">Equip: Increases damage and healing done by magical spells and effects by up to 9.</span><br>"
    + "<span class=\"q\">Soulforge Armor (0/8)</span><div class=\"q0 indent\"><span>Soulforge Boots</span></div>"
    + "<span class=\"q0\">(4) Set : Chance on melee autoattack and spellcast to increase your damage.</span><br>"
    + "<span class=\"q0\">(6) Set : Equip: never shown, as set bonuses start with their count.</span></td></tr></table>",
};

test("Wowhead tooltips give their effect lines as plain text, in tooltip order", () => {
  assert.deepEqual(parseWowheadEffects(robe, "Robe of the Archmage"), [
    "Equip: Improves your chance to get a critical strike by 1.0%.",
    "Equip: Increases damage and healing done by magical spells and effects by up to 40.",
    "Use: Restores 375 to 625 mana. (5 Min Cooldown)",
  ]);
  assert.deepEqual(parseWowheadEffects(gauntlets, "Soulforge Gauntlets"),
    ["Equip: Increases damage and healing done by magical spells and effects by up to 9."], "set bonuses are left out");
  assert.deepEqual(parseWowheadEffects({ name: "Band", tooltip: "<b>Band</b><br>+10 Stamina" }, "Band"), [], "an item without effects is read");
  assert.deepEqual(parseWowheadEffects({ name: "Tome", tooltip: "<span class=\"q2\">Use: Learn &quot;Arcane&quot; &amp; more &#x26; &#38;.</span>" }),
    ["Use: Learn \"Arcane\" & more & &."], "entities are decoded");
});

test("a tooltip for another item is not used, and a malformed one is an error", () => {
  assert.equal(parseWowheadEffects(robe, "Robe of the Archmagi"), null);
  assert.throws(() => parseWowheadEffects({ error: "Entity not found" }, "Robe of the Archmage"), ArmoryError);
  assert.throws(() => parseWowheadEffects(null), ArmoryError);
});

test("profiles add Wowhead's effects of the kinds Blizzard left out, before Blizzard's effects and set bonuses", () => {
  const blizzard = ["Binds when picked up", "96 Armor", "+12 Intellect", "Enchanted: +7 Intellect",
    "Use: Restores 375 to 625 mana. (5 Min Cooldown)", "(2) Set: +200 Armor."];
  const wowhead = parseWowheadEffects(robe, "Robe of the Archmage");
  assert.deepEqual(withWowheadEffects(blizzard, wowhead), ["Binds when picked up", "96 Armor", "+12 Intellect", "Enchanted: +7 Intellect",
    "Equip: Improves your chance to get a critical strike by 1.0%.",
    "Equip: Increases damage and healing done by magical spells and effects by up to 40.",
    "Use: Restores 375 to 625 mana. (5 Min Cooldown)", "(2) Set: +200 Armor."]);
  // The staff from the bug report: Blizzard sends stats only.
  assert.deepEqual(withWowheadEffects(["Binds when picked up", "54 - 81 Damage", "+13 Spirit"],
    ["Equip: Increases damage and healing done by magical spells and effects by up to 36."]),
  ["Binds when picked up", "54 - 81 Damage", "+13 Spirit", "Equip: Increases damage and healing done by magical spells and effects by up to 36."]);
  assert.deepEqual(withWowheadEffects(["Use: Other wording."], ["Use: Different wording."]), ["Use: Other wording."], "Blizzard's own kind wins");
  assert.deepEqual(withWowheadEffects(["+5 Stamina"], undefined), ["+5 Stamina"], "unread items keep Blizzard's lines");
});
