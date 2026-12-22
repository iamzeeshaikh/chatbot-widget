// Form fields with the unit in the label count as a size (Saifullah, 21 Dec 2026).
import assert from 'node:assert/strict'
import { hasMeasurement, labelledDimensions } from '../lib/quotebotcore.ts'

const frankie = 'PRICE THIS DISPLAY from thedisplayboxes.co.uk/hanging-display-cards/ Style: Backing card with die cut shape Width mm: 80 Depth mm: 20 Height mm: 130 Board: White card Print: One or two colours Finish: Spot UV Quantity: 500'
assert.equal(labelledDimensions(frankie), 3)
assert.equal(hasMeasurement(frankie), true)
assert.equal(labelledDimensions('Width (cm): 12\nHeight (cm): 30'), 2)
assert.equal(labelledDimensions('Diameter in = 3, Height in = 5'), 2)
assert.equal(labelledDimensions('Width: 4 Length: 6'), 2)
// Not a size
assert.equal(labelledDimensions('Size: Standard Quantity: 500'), 0)
assert.equal(hasMeasurement('Size: Standard Quantity: 500'), false)
assert.equal(labelledDimensions('I need width and height options, 500 pcs'), 0)
assert.equal(labelledDimensions('Width mm: 80'), 1)
console.log('sizefields ok')
