import { formatNumber, formatPercent } from '@/lib/number-display';
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { Text } from '@/components/ui/presentation';
import type { BreakdownItem } from '@/features/cost/ui-types';
import { formatSgd } from '@/lib/formatters';

/** All dimensions use the same dense worksheet, with figures from the canonical reconciler. */
export function BreakdownTable({ items }: { items: BreakdownItem[] }) {
  const totalMandays = items.reduce((sum, item) => sum + item.mandays, 0);
  return (
    <Table aria-label="Cost dimension summary" className="min-w-[640px]">
      <TableHeader>
        <TableRow>
          <TableHead>Dimension / 维度</TableHead>
          <TableHead variant="numeric">Mandays / 人天</TableHead>
          <TableHead variant="numeric">MD share / 人天占比</TableHead>
          <TableHead variant="numeric">Cost / 成本</TableHead>
          <TableHead variant="numeric">Cost share / 成本占比</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.name}>
            <TableCell variant="label">
              {item.name}
              {item.nameZh && <Text tone="muted"> · {item.nameZh}</Text>}
            </TableCell>
            <TableCell variant="numeric">
              {formatNumber(item.mandays)}
            </TableCell>
            <TableCell variant="numeric">
              {formatPercent(
                totalMandays ? (item.mandays / totalMandays) * 100 : 0,
                1,
              )}
            </TableCell>
            <TableCell variant="numeric">{formatSgd(item.amount)}</TableCell>
            <TableCell variant="numeric">
              {formatPercent(item.share, 1)}
            </TableCell>
          </TableRow>
        ))}
        {!items.length && (
          <TableRow>
            <TableCell colSpan={5}>No costs / 暂无成本</TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}
