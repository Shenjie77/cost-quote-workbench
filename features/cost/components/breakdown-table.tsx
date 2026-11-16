import { formatNumber, formatPercent } from '@/lib/number-display';
import { Fragment } from 'react';
import {
  SummarySectionHeader,
  categorySubtotalLabel,
} from './summary-section-header';
import { roundMoney, roundQuantity } from '../domain';
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableFooter,
} from '@/components/ui/table';
import { Surface, Text } from '@/components/ui/presentation';
import type { BreakdownItem } from '@/features/cost/ui-types';
import { formatSgd } from '@/lib/formatters';

/** All dimensions use the same dense worksheet, with figures from the canonical reconciler. */
export function BreakdownTable({
  items = [],
  sections,
  totalLabel = 'Total Cost with Risk',
}: {
  items?: BreakdownItem[];
  sections?: { key: string; label: string; items: BreakdownItem[] }[];
  totalLabel?: string;
}) {
  const allItems = sections
    ? sections.flatMap((section) => section.items)
    : items;
  const totalMandays = roundQuantity(
    allItems.reduce((sum, item) => sum + item.mandays, 0),
  );
  const totalCost = roundMoney(
    allItems.reduce((sum, item) => sum + item.amount, 0),
  );
  const detailRows = (
    entries: BreakdownItem[],
    mandays: number,
    category?: string,
  ) =>
    entries.map((item) => (
      <TableRow key={item.key ?? item.name}>
        {sections && <TableCell>{category}</TableCell>}
        <TableCell variant="label">
          {item.name}
          {item.nameZh && <Text tone="muted"> · {item.nameZh}</Text>}
        </TableCell>
        <TableCell variant="numeric">{formatNumber(item.mandays)}</TableCell>
        <TableCell variant="numeric">
          {formatPercent(mandays ? (item.mandays / mandays) * 100 : 0, 1)}
        </TableCell>
        <TableCell variant="numeric">{formatSgd(item.amount)}</TableCell>
        <TableCell variant="numeric">{formatPercent(item.share, 1)}</TableCell>
      </TableRow>
    ));
  return (
    <>
      <Table aria-label="Cost dimension summary" className="min-w-[640px]">
        <TableHeader>
          <TableRow>
            {sections && <TableHead>Category</TableHead>}
            <TableHead>Dimension / 维度</TableHead>
            <TableHead variant="numeric">Mandays / 人天</TableHead>
            <TableHead variant="numeric">
              {sections ? 'MD % / 分类内人天' : 'MD share / 人天占比'}
            </TableHead>
            <TableHead variant="numeric">Cost / 成本</TableHead>
            <TableHead variant="numeric">
              {sections ? 'Cost % / 分类内成本' : 'Cost share / 成本占比'}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sections
            ? sections.map((section) => {
                const mandays = roundQuantity(
                  section.items.reduce((sum, item) => sum + item.mandays, 0),
                );
                const cost = roundMoney(
                  section.items.reduce((sum, item) => sum + item.amount, 0),
                );
                return (
                  <Fragment key={section.key}>
                    <SummarySectionHeader label={section.label} columns={6} />
                    {detailRows(section.items, mandays, section.label)}
                    {!section.items.length && (
                      <TableRow>
                        <TableCell colSpan={6}>No costs / 暂无成本</TableCell>
                      </TableRow>
                    )}
                    <TableRow tone="subtotal">
                      <TableCell colSpan={2}>
                        {categorySubtotalLabel(section.label)}
                      </TableCell>
                      <TableCell variant="numeric">
                        {formatNumber(mandays)}
                      </TableCell>
                      <TableCell variant="numeric">
                        {formatPercent(mandays ? 100 : 0, 1)}
                      </TableCell>
                      <TableCell variant="numeric">{formatSgd(cost)}</TableCell>
                      <TableCell variant="numeric">
                        {formatPercent(cost ? 100 : 0, 1)}
                      </TableCell>
                    </TableRow>
                  </Fragment>
                );
              })
            : detailRows(items, totalMandays)}
          {!(sections ? sections.length : items.length) && (
            <TableRow>
              <TableCell colSpan={sections ? 6 : 5}>
                No costs / 暂无成本
              </TableCell>
            </TableRow>
          )}
        </TableBody>
        {sections && (
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2}>{totalLabel}</TableCell>
              <TableCell variant="numeric">
                {formatNumber(totalMandays)}
              </TableCell>
              <TableCell variant="numeric">
                {formatPercent(totalMandays ? 100 : 0, 1)}
              </TableCell>
              <TableCell variant="numeric">{formatSgd(totalCost)}</TableCell>
              <TableCell variant="numeric">
                {formatPercent(totalCost ? 100 : 0, 1)}
              </TableCell>
            </TableRow>
          </TableFooter>
        )}
      </Table>
      {sections && (
        <Surface as="p" variant="footer" tone="muted" textRole="body-small">
          Shares are within each Category. Subcontract shows subcontract costs
          only. 占比按当前分类计算；分包页仅汇总分包成本。
        </Surface>
      )}
    </>
  );
}
