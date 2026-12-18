import type { Config } from 'payload'

import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import fs from 'fs'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import path from 'path'
import { buildConfig } from 'payload'
import sharp from 'sharp'
import { fileURLToPath } from 'url'

import { auditLogPlugin } from '../src/index.js'
import { devUser } from './helpers/credentials.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

if (!process.env.ROOT_DIR) {
  process.env.ROOT_DIR = dirname
}

/**
 * Picks the database from TEST_DB: sqlite (default, file dev/test.db), postgres (DATABASE_URL)
 * or mongodb (an in-memory replica set).
 */
let memoryDB: MongoMemoryReplSet | undefined

/** Stops the in-memory MongoDB started for TEST_DB=mongodb. Call it after payload.destroy(). */
export const stopTestDb = async (): Promise<void> => {
  await memoryDB?.stop()
  memoryDB = undefined
}

const buildDatabase = async (): Promise<Config['db']> => {
  const kind = process.env.TEST_DB || 'sqlite'

  if (kind === 'postgres') {
    return postgresAdapter({
      pool: { connectionString: process.env.DATABASE_URL || '' },
      push: true,
    })
  }

  if (kind === 'mongodb') {
    memoryDB = await MongoMemoryReplSet.create({
      replSet: { count: 1, dbName: 'payloadmemory' },
    })
    return mongooseAdapter({ ensureIndexes: true, url: `${memoryDB.getUri()}&retryWrites=true` })
  }

  const dbFile = path.resolve(dirname, 'test.db')
  // Tests start from a clean file. The dev server builds this config once per bundle, so it must
  // not delete a file another bundle already has open.
  if (process.env.VITEST) {
    fs.rmSync(dbFile, { force: true })
  }
  // Payload's SQLite adapter runs without transactions unless `transactionOptions` is set, and
  // then a failed save keeps its audit entry. Apps on SQLite must set it.
  return sqliteAdapter({ client: { url: `file:${dbFile}` }, transactionOptions: {} })
}

const buildDevConfig = async () => {
  return buildConfig({
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
      user: 'users',
    },
    collections: [
      {
        slug: 'users',
        auth: true,
        fields: [
          { name: 'name', type: 'text' },
          { name: 'roles', type: 'relationship', hasMany: true, relationTo: 'roles' },
        ],
      },
      {
        slug: 'roles',
        fields: [{ name: 'name', type: 'text' }],
      },
      {
        slug: 'posts',
        fields: [
          { name: 'title', type: 'text', required: true },
          { name: 'content', type: 'textarea' },
        ],
        hooks: {
          beforeChange: [
            // Test-only: lets the integration tests drive a failed save.
            ({ data }) => {
              if (data?.title === 'boom') {
                throw new Error('boom')
              }
              return data
            },
          ],
        },
        trash: true,
        versions: { drafts: true },
      },
      {
        slug: 'media',
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, 'media'),
        },
      },
    ],
    db: await buildDatabase(),
    editor: lexicalEditor(),
    plugins: [
      auditLogPlugin({
        collections: ['posts', 'media', 'users'],
        read: ({ req }) => Boolean(req.user),
      }),
      // Test-only, and it must come after the audit plugin so its afterChange hook runs after the
      // audit entry is written. It makes the save fail late, to prove the entry rolls back.
      (config) => ({
        ...config,
        collections: (config.collections ?? []).map((collection) =>
          collection.slug === 'posts'
            ? {
                ...collection,
                hooks: {
                  ...collection.hooks,
                  afterChange: [
                    ...(collection.hooks?.afterChange ?? []),
                    ({ doc }) => {
                      if (doc?.title === 'boom-late') {
                        throw new Error('boom-late')
                      }
                      return doc
                    },
                    // Test-only: during a version restore, run a nested update on another collection
                    // through the shared req to prove nested intents do not overwrite each other.
                    async ({ doc, req }) => {
                      const nestedUserId = req.context?.auditNestedUserId
                      const nestedEmail = req.context?.auditNestedEmail
                      if (
                        req.context?.isRestoringVersion === true &&
                        req.context?.auditNestedDone !== true &&
                        (typeof nestedUserId === 'string' || typeof nestedUserId === 'number') &&
                        typeof nestedEmail === 'string'
                      ) {
                        req.context.auditNestedDone = true
                        await req.payload.update({
                          id: nestedUserId,
                          collection: 'users',
                          data: { name: 'nested-update', email: nestedEmail },
                          req,
                        })
                      }
                      return doc
                    },
                  ],
                },
              }
            : collection,
        ),
      }),
    ],
    // The e2e tests sign in as the dev user, so the dev server makes sure one exists.
    onInit: async (payload) => {
      if (process.env.VITEST) {
        return
      }
      const existing = await payload.find({
        collection: 'users',
        limit: 1,
        where: { email: { equals: devUser.email } },
      })
      if (existing.totalDocs === 0) {
        await payload.create({
          collection: 'users',
          data: { email: devUser.email, password: devUser.password },
        })
      }
    },
    secret: process.env.PAYLOAD_SECRET ?? 'dev-secret-not-for-production',
    sharp,
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  })
}

export default buildDevConfig()
