/**
 * Step 1 of the Build a Lab wizard starts with every product group collapsed, so the cards inside are not visible, clickable, or
 * focusable until a group is open. A browser test that has to choose a product opens them all first, the way a person does with
 * "Expand all". Tests of the collapsing itself (lab-builder-product-group-disclosure-browser.test.js) do not use this.
 */

/** Wait for the product groups to be drawn, press Expand all, and wait until the product checkboxes can be reached. */
export async function expandAllProducts(page) {
  await page.waitForSelector("#lb-pgroups-expand-all");
  await page.click("#lb-pgroups-expand-all");
  await page.waitForSelector("#lb-product-options input");
}
