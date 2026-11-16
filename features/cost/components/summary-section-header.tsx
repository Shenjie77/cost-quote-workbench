import { TableRow, TableCell } from '@/components/ui/table';

/** Shared category heading for Group and all category-based cost summaries. */
export function SummarySectionHeader({
  label,
  columns,
  category = true,
}: {
  label: string;
  columns: number;
  category?: boolean;
}) {
  return (
    <TableRow tone="subtotal">
      <TableCell colSpan={columns}>
        {category ? `Category: ${label}` : label}
      </TableCell>
    </TableRow>
  );
}

export const categorySubtotalLabel = (label: string) =>
  `${label} — Category Subtotal`;
