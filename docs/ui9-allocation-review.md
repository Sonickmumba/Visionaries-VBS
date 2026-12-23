# UI9 financial review — decision required

The current calculator can balance the whole pool while assigning a negative amount to one member. Financial acceptance remains open. The UI flags this condition without changing any amount or imposing a new posting rule.

| Equal allocation case | Members | Base | Pool at 15% | First charges per member | Last charge |
| --- | ---: | ---: | ---: | ---: | ---: |
| Small pool | 30 | K1.20 | K0.18 | K0.01 | −K0.11 |
| Large group | 500 | K320.00 | K48.00 | K0.10 | −K1.90 |

The existing method rounds each earlier member’s share and gives the last member the remainder. Both tests reconcile the base and the charge independently. A separate share-out test distributes K0.18 of surplus among 30 people and also produces −K0.11 for the last member. These examples use synthetic data. The live cycle was untouched.

## Decision for the group

Review any negative amount before posting. Consider distributing whole ngwee by largest fractional remainder with a documented tie-break for equal shares. Decide independently how to handle assigned bases, interest charges and share-out amounts, which rounding policies apply, and how to treat previously posted records. No correction has been authorised or applied.

After approval, retain these examples as historical comparisons. Verify conservation of each total, nonnegative allocations for positive pools, eligibility, deterministic ties, proportional weights and the absence of changes to previous receipts.

Run the isolated reproduction with `cd backend && ./node_modules/.bin/vitest run tests/ui9Residual.test.js`. Passing these tests confirms reproduction of the issue.
