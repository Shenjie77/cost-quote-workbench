import { Surface, Text } from '@/components/ui/presentation';
import { CheckInput } from '@/components/ui/check-input';
import { PercentageInput } from '@/components/ui/percentage-input';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  validateProfitShareRates,
  type ProfitShareRate,
} from '@/features/quote/profit-share';

/** Rates are global defaults. Changing these rows never changes an applied quote. */
export function ProfitShareEditor({
  items,
  setItems,
  query,
}: {
  items: ProfitShareRate[];
  setItems: React.Dispatch<React.SetStateAction<ProfitShareRate[]>>;
  query: string;
}) {
  /** Patch one stable record; editing its company code does not rename the BU. */
  const update = (id: string, patch: Partial<ProfitShareRate>) =>
    setItems((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  const rows = items.filter((row) =>
    [row.bu, row.buCode || '']
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const errors = validateProfitShareRates(items);
  return (
    <>
      <Surface
        as="div"
        variant="toolbar"
        textRole="body-small"
        className="justify-between"
      >
        <div>
          <p>BU Rates / BU 占比</p>
          <Text as="p" tone="muted" className="mt-1">
            Share is deducted from the net quotation price. Existing quotations
            retain their applied rates.
          </Text>
        </div>
        <Button
          size="sm"
          onClick={() =>
            setItems((current) => [
              ...current,
              {
                id: `profit-share-${crypto.randomUUID()}`,
                bu: '',
                buCode: '',
                ratePercent: 0,
                active: true,
              },
            ])
          }
        >
          <Plus /> Add BU
        </Button>
      </Surface>
      <div className="min-w-0">
        <Table className="min-w-[580px]">
          <TableHeader>
            <TableRow tone="subtotal">
              <TableHead>BU</TableHead>
              <TableHead className="w-48">BU Code</TableHead>
              <TableHead variant="numeric" className="w-48 text-right">
                Profit Share Rate (%)
              </TableHead>
              <TableHead variant="numeric">
                CPQ Cost (%) / CPQ 成本占比
              </TableHead>
              <TableHead className="w-24 text-center">Active</TableHead>
              <TableHead className="w-20 text-center">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <Input
                    aria-label={`${row.bu || 'New BU'} business unit`}
                    value={row.bu}
                    placeholder="Enter the BU used in cost inputs"
                    maxLength={200}
                    onChange={(event) =>
                      update(row.id, { bu: event.target.value })
                    }
                  />
                </TableCell>
                <TableCell>
                  <Input
                    aria-label={`${row.bu || 'New BU'} BU code`}
                    value={row.buCode || ''}
                    placeholder="Company code (optional)"
                    maxLength={200}
                    onChange={(event) =>
                      update(row.id, { buCode: event.target.value })
                    }
                  />
                </TableCell>
                <TableCell>
                  <PercentageInput
                    className="financial-numeral h-8 text-right"
                    aria-label={`${row.bu || 'New BU'} profit share rate`}
                    value={row.ratePercent}
                    min={0}
                    max={100}
                    step="0.01"
                    onChange={(event) =>
                      update(row.id, {
                        ratePercent: Number(event.target.value),
                      })
                    }
                  />
                </TableCell>
                <TableCell variant="numeric">
                  <Input
                    type="number"
                    aria-label={`${row.bu || 'New BU'} CPQ cost percentage`}
                    value={row.cpqCostPercent ?? ''}
                    placeholder="Not set / 未设置"
                    min="0.01"
                    max="100"
                    step="0.01"
                    onChange={(event) =>
                      update(row.id, {
                        cpqCostPercent:
                          event.target.value === ''
                            ? null
                            : Number(event.target.value),
                      })
                    }
                  />
                </TableCell>
                <TableCell className="text-center">
                  <CheckInput
                    type="checkbox"
                    aria-label={`${row.bu || 'New BU'} active`}
                    checked={row.active}
                    onChange={(event) =>
                      update(row.id, { active: event.target.checked })
                    }
                  />
                </TableCell>
                <TableCell className="text-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${row.bu || 'new BU'} profit share rate`}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete the profit share rate for ${row.bu || 'this BU'}? Existing quotation snapshots will be retained.`,
                        )
                      )
                        setItems((current) =>
                          current.filter((item) => item.id !== row.id),
                        );
                    }}
                  >
                    <Trash2 />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center">
                  {items.length
                    ? 'No matching BU.'
                    : 'No profit share rates configured. Add a BU and its rate, then save this tab.'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {!!errors.length && (
        <Surface
          role="alert"
          as="div"
          variant="footer"
          tone="danger"
          textRole="body-small"
        >
          {errors.map((error) => (
            <p key={error}>{error}</p>
          ))}
        </Surface>
      )}
      <Surface as="p" variant="footer" tone="muted" textRole="body-small">
        CPQ quote = BU Summary cost ÷ CPQ cost percentage. Enter 50 for 50%. CPQ
        报价 = BU 汇总成本 ÷ CPQ 成本占比；填写 50 表示 50%，未设置时不计算。 BU
        Code is for manual comparison with company records only. Cost inputs and
        profit sharing continue to use BU names. Unconfigured or inactive BUs
        use 0% and are flagged in Pricing Parameters. Apply updated rates
        explicitly from the quotation page.
      </Surface>
    </>
  );
}
