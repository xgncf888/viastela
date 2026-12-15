const fs = require('node:fs');

const expo = require('eslint-config-expo/flat');
const noRawDesignValues = require('./eslint/no-raw-design-values');

/**
 * The keys sign-out clears are spelled in one file only. The selector is built from that file's own
 * 'viastela.*' literals, so adding a key there extends the rule; prefix match, so 'viastela.studio-outbox.v1.' + id
 * and longer spellings are caught too.
 */
const STUDIO_KEYS_FILES = ['src/data/studio-storage-keys.ts'];
const studioKeyLiterals = STUDIO_KEYS_FILES.flatMap((file) =>
  [...fs.readFileSync(require.resolve('./' + file), 'utf8').matchAll(/'(viastela\.[^']+)'/g)].map((match) => match[1]),
);
const studioKeyRegex = '/^(' + studioKeyLiterals.map((key) => key.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|') + ')/';
const studioKeyMessage = 'Account storage keys live in ' + STUDIO_KEYS_FILES.join(', ') + ' only (sign-out clears that list). Import the constant.';

const coreImports = {
  paths: [
    { name: 'react', message: 'src/core is pure TypeScript and cannot import React.' },
    { name: 'react-native', message: 'src/core is pure TypeScript and cannot import React Native.' },
    { name: '@supabase/supabase-js', message: 'Only src/data may call Supabase.' },
  ],
  patterns: [
    {
      group: ['@/ui', '@/ui/*', '@/features', '@/features/*', 'expo', 'expo-*', '@supabase/*'],
      message: 'src/core cannot depend on UI, data, features, Expo, or Supabase.',
    },
    {
      // One exception: studio-storage-keys is the sign-out key list (constants only, no imports), read by core too.
      regex: '^@/data(/(?!studio-storage-keys$).*)?$',
      message: 'src/core cannot depend on UI, data, features, Expo, or Supabase.',
    },
  ],
};

module.exports = [
  ...expo,
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      '.expo/**',
      'supabase/**',
      'coverage/**',
      'scripts/**',
      'web-build/**',
      'releases/**',
      '**/*.app/**',
      'ios/**',
      'android/**',
    ],
  },
  {
    files: ['app/**/*.{ts,tsx}', 'src/**/*.{ts,tsx}'],
    ignores: [...STUDIO_KEYS_FILES, '**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'Literal[value=' + studioKeyRegex + ']', message: studioKeyMessage },
        { selector: 'TemplateElement[value.raw=' + studioKeyRegex + ']', message: studioKeyMessage },
      ],
    },
  },
  {
    files: ['app/**/*.{ts,tsx}', 'src/features/**/*.{ts,tsx}'],
    plugins: {
      viastela: {
        rules: {
          'no-raw-design-values': noRawDesignValues,
        },
      },
    },
    rules: {
      'viastela/no-raw-design-values': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@supabase/supabase-js',
              message: 'Only src/data may call Supabase.',
            },
          ],
          patterns: [
            {
              group: ['@/data/client', '**/data/client'],
              message: 'Call the functions in src/data. Do not import the Supabase client from a screen.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/ui/**/*.{ts,tsx}', 'src/config/**/*.ts', 'src/lib/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@supabase/supabase-js',
              message: 'Only src/data may call Supabase.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', coreImports],
    },
  },
];
