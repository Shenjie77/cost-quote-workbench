import { formatMoney } from '@/lib/money';
import { formatNumber } from '@/lib/number-display';
import {
  Surface,
  Text,
  Disclosure,
  DisclosureSummary,
} from '@/components/ui/presentation';
/** Version-level HQ travel opt-in with explicit, preserved expense assumptions. */
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  getHQTravelSummary,
  isHQTravelEnabled,
  isHQTravelResource,
  roundMoney,
  totalRowMandays,
  type CostInputRow,
  type ResourceType,
  type TravelSettings,
} from '@/features/cost/domain';
import { formatSgd } from '@/lib/formatters';
import { COST_LIMITS } from '../validation';

type TravelAmount = 'monthlyAllowance' | 'airfarePerTrip' | 'trips';

export function HQTravelPanel({
  rows,
  resourceTypes,
  settings,
  setSettings,
  setRows,
  locked = false,
  embedded = false,
  announce = () => {},
}: {
  rows: CostInputRow[];
  resourceTypes: ResourceType[];
  settings: TravelSettings;
  setSettings: React.Dispatch<React.SetStateAction<TravelSettings>>;
  setRows?: React.Dispatch<React.SetStateAction<CostInputRow[]>>;
  locked?: boolean;
  embedded?: boolean;
  announce?: (message: string) => void;
}) {
  const summary = getHQTravelSummary(rows, resourceTypes, settings);
  const enabled = isHQTravelEnabled(settings);
  const hqRows = rows.flatMap((row) => {
    const resource = resourceTypes.find((item) => item.id === row.reTypeId);
    return resource && isHQTravelResource(resource, settings)
      ? [{ row, resource }]
      : [];
  });
  const updateAmount = (key: TravelAmount, raw: string, round = false) => {
    if (locked || !enabled) return;
    const amount = Number(raw);
    if (
      !Number.isFinite(amount) ||
      amount < 0 ||
      amount > (key === 'trips' ? COST_LIMITS.trips : COST_LIMITS.money) ||
      (key === 'trips' && !Number.isInteger(amount))
    ) {
      announce(
        key === 'trips'
          ? 'Round trips must be a whole number between 0 and 100,000.'
          : 'Enter a valid non-negative travel amount.',
      );
      return;
    }
    setSettings((current) => ({
      ...current,
      [key]: round ? roundMoney(amount) : amount,
    }));
  };
  const mandaysPerMonth = [
    ...new Set(
      summary.hqRows.map(
        (row) =>
          resourceTypes.find((resource) => resource.id === row.reTypeId)
            ?.mandaysPerMonth || 21.75,
      ),
    ),
  ];
  return (
    <Surface
      as="section"
      variant={embedded ? 'plain' : 'panel'}
      className="min-w-0 overflow-hidden"
      aria-label="HQ travel cost"
    >
      <Surface as="header" variant="header" className="justify-between">
        <div>
          <Surface
            as="label"
            variant="inline-field"
            textRole="body-main"
            className="flex items-center"
          >
            <Checkbox
              aria-label="Include HQ travel cost"
              checked={enabled}
              disabled={locked}
              onCheckedChange={(checked) => {
                if (!locked)
                  setSettings((current) => ({
                    ...current,
                    enabled: checked === true,
                  }));
              }}
            />
            Include HQ Travel
          </Surface>
          <Text as="p" tone="muted" textRole="body-small" className="mt-1">
            {enabled
              ? 'Calculated from HQ effort and the expenses below.'
              : 'Off · HQ effort is available for reference; no travel cost is included.'}
          </Text>
        </div>
        <div className="shrink-0 text-right">
          <Text as="p" tone="muted" textRole="body-small">
            HQ Travel · SGD
          </Text>
          <Text
            as="p"
            tone="primary"
            textRole="body-main"
            className="mt-1 tabular-nums"
          >
            {formatMoney(summary.totalCost)}
          </Text>
        </div>
      </Surface>
      <Surface
        as="div"
        variant="footer"
        textRole="body-small"
        className="flex flex-wrap items-center"
      >
        <span>
          <Text as="span" tone="muted">
            Travelling HQ effort / 出差人天{' '}
          </Text>
          <strong className="tabular-nums">
            {formatNumber(summary.hqMandays)} MD
          </strong>
        </span>
        <span>
          <Text as="span" tone="muted">
            Equivalent{' '}
          </Text>
          <strong className="tabular-nums">
            {formatNumber(summary.months, 2)} months
          </strong>
        </span>
        {summary.hqMandays > 0 && (
          <Text as="span" tone="muted">
            {mandaysPerMonth.join(' / ')} MD per month
          </Text>
        )}
      </Surface>
      {enabled && (
        <>
          <Surface
            as="div"
            variant="footer"
            className="grid grid-cols-2 sm:grid-cols-3"
          >
            {(
              [
                [
                  'monthlyAllowance',
                  'Monthly allowance',
                  'Monthly HQ allowance',
                ],
                ['trips', 'Round trips', 'Number of HQ round trips'],
                [
                  'airfarePerTrip',
                  'Airfare per trip',
                  'Airfare per HQ round trip',
                ],
              ] as const
            ).map(([key, label, ariaLabel]) => (
              <Surface
                key={key}
                as="label"
                variant="field"
                tone="muted"
                textRole="body-small"
                className="min-w-0"
              >
                <span className="block">
                  {label}
                  {key !== 'trips' && (
                    <Text as="span" textRole="body-small" className="ml-1">
                      SGD
                    </Text>
                  )}
                </span>
                <Input
                  money={key !== 'trips'}
                  aria-label={ariaLabel}
                  type="number"
                  min={0}
                  max={key === 'trips' ? COST_LIMITS.trips : COST_LIMITS.money}
                  step={key === 'trips' ? 1 : 'any'}
                  className="w-full text-right tabular-nums"
                  value={settings[key]}
                  disabled={locked}
                  onChange={(event) => updateAmount(key, event.target.value)}
                  onBlur={(event) =>
                    updateAmount(key, event.target.value, true)
                  }
                />
              </Surface>
            ))}
          </Surface>
          {!summary.required && (
            <Surface as="p" variant="footer" tone="muted" textRole="body-small">
              No travelling HQ mandays. / 当前没有计入差旅的 HQ 人天。
            </Surface>
          )}
          <Surface
            as="div"
            variant="footer"
            textRole="body-small"
            className="flex flex-wrap items-center justify-between"
          >
            <span>
              <Text as="span" tone="muted">
                Monthly expenses{' '}
              </Text>
              <strong className="tabular-nums">
                {formatSgd(summary.allowanceCost)}
              </strong>
            </span>
            <span>
              <Text as="span" tone="muted">
                Airfare{' '}
              </Text>
              <strong className="tabular-nums">
                {formatSgd(summary.airfareCost)}
              </strong>
            </span>
            <Text as="span" tone="muted">
              No labour uplift or 3% allowance
            </Text>
          </Surface>
          {hqRows.length > 0 && (
            <Disclosure>
              <DisclosureSummary className="cursor-pointer">
                HQ travel rows / 差旅行 · {summary.hqRows.length}/
                {hqRows.length}
              </DisclosureSummary>
              <Surface as="p" variant="body" tone="muted" textRole="body-small">
                Uncheck remote support rows. Enter round trips for travelling
                staff. / 取消勾选远程支持行，往返次数按实际出差人员填写。
              </Surface>
              <Surface
                as="ul"
                variant="body"
                tone="muted"
                textRole="body-small"
                className="space-y-1"
              >
                {hqRows.map(({ row, resource }, index) => (
                  <li key={row.id}>
                    <Surface
                      as="label"
                      variant="inline-field"
                      className="flex items-center"
                    >
                      <Checkbox
                        aria-label={`Include HQ travel for row ${index + 1}: ${row.scope || resource.code}`}
                        checked={row.hqTravelExcluded !== true}
                        disabled={locked || !setRows}
                        onCheckedChange={(checked) => {
                          if (locked) return;
                          setRows?.((current) =>
                            current.map((item) =>
                              item.id === row.id
                                ? {
                                    ...item,
                                    hqTravelExcluded: checked !== true,
                                  }
                                : item,
                            ),
                          );
                        }}
                      />
                      <span>
                        {[
                          index + 1,
                          row.groupName,
                          row.scope,
                          row.bu,
                          resource.code,
                          `${formatNumber(totalRowMandays(row))} MD`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </Surface>
                  </li>
                ))}
              </Surface>
            </Disclosure>
          )}
        </>
      )}
    </Surface>
  );
}
