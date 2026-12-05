import assert from "node:assert/strict";
import test from "node:test";
import { ArmoryError, sameItemName } from "../src/features/forever/forever-armory";
import { parseWowheadItem } from "../src/features/forever/forever-wowhead";

// Trimmed from nether.wowhead.com/forever/tooltip/item/14152 and /226975 as served on 5 December 2026.
const robe = {
  name: "Robe of the Archmage", quality: 4,
  tooltip: "<table><tr><td><!--nstart--><b class=\"q4\">Robe of the Archmage</b><!--nend--><span class=\"q\"><br>Item Level <!--ilvl-->62</span><br>Binds when picked up"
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
  assert.deepEqual(parseWowheadItem(robe, "Robe of the Archmage"), { level: 62, effects: [
    "Equip: Improves your chance to get a critical strike by 1.0%.",
    "Equip: Increases damage and healing done by magical spells and effects by up to 40.",
    "Use: Restores 375 to 625 mana. (5 Min Cooldown)",
  ] });
  assert.deepEqual(parseWowheadItem(gauntlets, "Soulforge Gauntlets"),
    { level: null, effects: ["Equip: Increases damage and healing done by magical spells and effects by up to 9."] }, "set bonuses are left out");
  assert.deepEqual(parseWowheadItem({ name: "Band", tooltip: "<b>Band</b><br>+10 Stamina" }, "Band"), { level: null, effects: [] }, "an item without effects is read");
  assert.deepEqual(parseWowheadItem({ name: "Tome", tooltip: "<span class=\"q2\">Use: Learn &quot;Arcane&quot; &amp; more &#x26; &#38;.</span>" }),
    { level: null, effects: ["Use: Learn \"Arcane\" & more & &."] }, "entities are decoded");
});

test("a tooltip for another item is not used, and a malformed one is an error", () => {
  assert.equal(parseWowheadItem(robe, "Robe of the Archmagi"), null);
  assert.equal(parseWowheadItem(robe, "Robe of the Archmage of the Owl")?.level, 62, "a random suffix keeps the base item's tooltip");
  assert.throws(() => parseWowheadItem({ error: "Entity not found" }, "Robe of the Archmage"), ArmoryError);
  assert.throws(() => parseWowheadItem(null), ArmoryError);
});

test("item names match their base name when Forever shows a random suffix", () => {
  assert.ok(sameItemName("Heavy Lamellar Helm of the Tiger", "Heavy Lamellar Helm"));
  assert.ok(sameItemName("Robe of the Archmage", "Robe of the Archmage"));
  assert.ok(!sameItemName("Heavy Lamellar Helm", "Heavy Lamellar Helm of the Tiger"), "never the other way round");
  assert.ok(!sameItemName("Heavy Lamellar Helmet", "Heavy Lamellar Helm"), "a longer name without a suffix is another item");
  assert.ok(!sameItemName("Band", null));
});
