import {
  calculatedYearCost,
  roundMoney,
  type CostInputRow,
  type ResourceType,
  type RateSettings,
} from './domain.ts';

/** Included 3% uplift is the difference from the same rounded HR calculation with allowance disabled. */
export function includedHrAllowance(
  rows: CostInputRow[],
  resources: ResourceType[],
  settings: RateSettings,
): number {
  const withoutAllowance = {
    ...settings,
    allowancePools: [],
    allowanceResourceTypeIds: [],
  };
  let included = 0;
  let base = 0;
  for (const row of rows) {
    if (
      resources.find((resource) => resource.id === row.reTypeId)?.category !==
      'internal'
    )
      continue;
    row.years.forEach((_, index) => {
      included += calculatedYearCost(row, index, resources, settings);
      base += calculatedYearCost(row, index, resources, withoutAllowance);
    });
  }
  return roundMoney(roundMoney(included) - roundMoney(base));
}
