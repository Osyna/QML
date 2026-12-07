import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { FindManyOptions, FindOptionsWhere, LessThan, MoreThan } from 'typeorm';
import { currentTenant } from './request-context';

export class ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  /** Keyset pagination: the last id of the previous page (fast on large tables, unlike offset). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  cursor?: number;
}

/** Find options for a tenant-scoped list: filters (undefined dropped), id order and paging. */
export function listOptions<T extends { id: number; tenantId: string }>(
  query: ListQuery,
  filter: Record<string, unknown> = {},
  order: 'ASC' | 'DESC' = 'ASC',
): FindManyOptions<T> {
  const where: Record<string, unknown> = Object.fromEntries(
    Object.entries(filter).filter(([, v]) => v !== undefined),
  );
  where.tenantId = currentTenant();
  if (query.cursor !== undefined)
    where.id = order === 'ASC' ? MoreThan(query.cursor) : LessThan(query.cursor);
  return {
    where: where as FindOptionsWhere<T>,
    order: { id: order } as FindManyOptions<T>['order'],
    take: query.limit ?? 100,
    skip: query.cursor !== undefined ? 0 : (query.offset ?? 0),
  };
}
