// Same-origin fixture page without the app: seed a legacy DB or isolated service
// without the app-shell scheduler upgrading it first. UI assertions use production dist.
import { origin } from './browserProfile.mjs'
export async function fixturePage(page) {
  const url=origin+'/qa/fixture'
  await page.route(url, route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated fixture</title>'}))
  await page.goto(url)
}
