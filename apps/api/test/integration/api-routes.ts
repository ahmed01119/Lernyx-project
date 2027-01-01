import { type INestApplication, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants.js';
import { ModulesContainer } from '@nestjs/core';
import { z } from 'zod';
import { IS_PUBLIC } from '../../src/common/auth/public.decorator.js';
import { AdminGuard } from '../../src/modules/identity/interface/admin.guard.js';
import { WorkspaceGuard } from '../../src/modules/workspaces/interface/workspace.guard.js';

/** What each argument of a handler is, as Nest numbers them (its RouteParamtypes). */
const BODY = 3;
const QUERY = 4;
const FILE = 8;

export interface ApiRoute {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** As written in the controller, without the prefix: `workspace/courses/:id`. */
  path: string;
  /** Who it lets in: anyone, a signed-in person, a member of a workspace, a platform admin. */
  door: 'PUBLIC' | 'SIGNED_IN' | 'WORKSPACE' | 'ADMIN';
  body: z.ZodType | null;
  query: z.ZodType | null;
  file: boolean;
}

/** Every route the API answers, read from the running app, so a new one cannot be forgotten. */
export function apiRoutes(app: INestApplication): ApiRoute[] {
  const routes: ApiRoute[] = [];
  const seen = new Set<unknown>();
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (typeof metatype !== 'function' || seen.has(metatype)) continue;
      seen.add(metatype);
      const type = metatype as unknown as { prototype: Record<string, unknown> };
      for (const name of Object.getOwnPropertyNames(type.prototype)) {
        const handler = type.prototype[name];
        if (typeof handler !== 'function') continue;
        const meta = (key: string, target: object) => Reflect.getMetadata(key, target) as unknown;
        const verb = meta(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (verb === undefined) continue;
        const guards = [
          ...((meta(GUARDS_METADATA, metatype) as unknown[] | undefined) ?? []),
          ...((meta(GUARDS_METADATA, handler) as unknown[] | undefined) ?? []),
        ];
        const args = Object.entries(
          (Reflect.getMetadata(ROUTE_ARGS_METADATA, metatype, name) ?? {}) as Record<
            string,
            { schema?: z.ZodType }
          >,
        );
        const schemaOf = (kind: number) =>
          args.find(([key]) => key.startsWith(`${kind}:`))?.[1].schema ?? null;
        const isPublic = meta(IS_PUBLIC, handler) ?? meta(IS_PUBLIC, metatype);
        for (const own of [meta(PATH_METADATA, handler) as string | string[]].flat()) {
          const path = [meta(PATH_METADATA, metatype) as string, own]
            .map((part) => part.replace(/^\/+|\/+$/g, ''))
            .filter(Boolean)
            .join('/');
          routes.push({
            method: RequestMethod[verb].toLowerCase() as ApiRoute['method'],
            path,
            door: guards.includes(WorkspaceGuard)
              ? 'WORKSPACE'
              : guards.includes(AdminGuard)
                ? 'ADMIN'
                : isPublic
                  ? 'PUBLIC'
                  : 'SIGNED_IN',
            body: schemaOf(BODY),
            query: schemaOf(QUERY),
            file: args.some(([key]) => key.startsWith(`${FILE}:`)),
          });
        }
      }
    }
  }
  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

type Json = Record<string, unknown> & {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Json[];
  oneOf?: Json[];
  allOf?: Json[];
  properties?: Record<string, Json | boolean>;
  not?: Json;
  required?: string[];
  items?: Json;
  prefixItems?: Json[];
  $ref?: string;
  $defs?: Record<string, Json>;
};

/**
 * A body the schema accepts, made from the schema: enough to get past the shape and reach the
 * question of whose the thing is. `idFor` gives the id of a field that takes one.
 */
export function exampleOf(
  schema: z.ZodType,
  idFor: (field: string, parent: Record<string, unknown>) => string,
): unknown {
  const root = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json;
  const make = (s: Json, field: string, parent: Record<string, unknown>): unknown => {
    if (s.$ref) return make(root.$defs![s.$ref.split('/').at(-1)!], field, parent);
    if ('const' in s) return s.const;
    if (s.enum) return s.enum[0];
    const choice = s.anyOf ?? s.oneOf;
    if (choice) return make(choice[0], field, parent);
    if (s.allOf) {
      return Object.assign(
        {},
        ...s.allOf.map((one) => make(one, field, parent) as object),
      ) as unknown;
    }
    switch ([s.type].flat()[0]) {
      case 'object': {
        const made: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(s.properties ?? {})) {
          // `false` and `not` mark a field the body must not have.
          if (typeof value === 'object' && !value.not) made[key] = make(value, key, made);
        }
        return made;
      }
      case 'array':
        if (s.prefixItems) return s.prefixItems.map((one) => make(one, field, parent));
        return Array.from({ length: Math.max(1, Number(s.minItems ?? 0)) }, () =>
          make(s.items ?? {}, field, parent),
        );
      case 'integer':
      case 'number':
        return Math.max(1, Number(s.minimum ?? 1));
      case 'boolean':
        return true;
      case 'null':
        return null;
      case 'string': {
        if (s.format === 'uuid') return idFor(field, parent);
        if (s.format === 'date') return '2027-06-01';
        if (s.format === 'date-time') return '2027-06-01T10:00:00.000Z';
        if (s.format === 'email') return 'someone@example.com';
        return 'text'.padEnd(Number(s.minLength ?? 0), 'x').slice(0, Number(s.maxLength ?? 99));
      }
      default:
        return 'text';
    }
  };
  return make(root, '', {});
}
