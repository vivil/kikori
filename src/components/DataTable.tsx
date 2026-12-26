import { Table, cx } from "@lily-ui/react";
import { useId, type ReactNode } from "react";

export interface Row {
  key: string;
  head: ReactNode;
  cells: ReactNode[];
  className?: string;
}

/**
 * A table whose first column names each row. A wide one scrolls inside its own region, so the page never scrolls
 * sideways. Below `stack` ("never" for a table of short numbers) each row becomes a block that repeats the column names beside the values. The role
 * attributes keep it a table for screen readers when that changes how it is displayed.
 */
export function DataTable({ caption, captionHidden = false, columns, rows, stack = "narrow", className }: { caption: ReactNode; captionHidden?: boolean; columns: string[]; rows: Row[]; stack?: "narrow" | "wide" | "never"; className?: string }) {
  const id = useId();
  const [first, ...others] = columns;
  return (
    <div className="scroll" role="region" aria-labelledby={id} tabIndex={0}>
      <Table
        role="table"
        caption={
          <span id={id} className={captionHidden ? "visually-hidden" : undefined}>
            {caption}
          </span>
        }
        className={cx("table", `table--${stack}`, className)}
      >
        <thead role="rowgroup">
          <tr role="row">
            {first ? (
              <th scope="col" role="columnheader">
                {first}
              </th>
            ) : (
              <td role="cell" />
            )}
            {others.map((column) => (
              <th key={column} scope="col" role="columnheader">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={row.key} role="row" className={row.className}>
              <th scope="row" role="rowheader">
                {row.head}
              </th>
              {row.cells.map((cell, index) => (
                <td key={index} role="cell" data-label={others[index]}>
                  <span>{cell}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
