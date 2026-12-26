const js = require('@eslint/js');
const globals = require('globals');

const sharedRules = {
  // Empty catch blocks are used intentionally to swallow best-effort cleanup errors.
  'no-empty': ['error', { allowEmptyCatch: true }],
  // `vars: 'local'` lets client scripts expose top-level globals (PeerCrypto, PeerRTC, PeerTunnel).
  'no-unused-vars': ['error', {
    args: 'after-used',
    argsIgnorePattern: '^_',
    caughtErrors: 'none',
    vars: 'local'
  }]
};

module.exports = [
  {
    ignores: [
      '**/node_modules/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'assets/**'
    ]
  },
  js.configs.recommended,
  {
    files: ['server/src/**/*.js', 'tests/**/*.js', 'playwright.config.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...globals.node }
    },
    rules: sharedRules
  },
  {
    files: ['client/public/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: {
        ...globals.browser,
        // Shared script globals exposed by crypto.js and rtc.js.
        PeerCrypto: 'readonly',
        PeerRTC: 'readonly'
      }
    },
    rules: {
      ...sharedRules,
      // PeerCrypto / PeerRTC / PeerTunnel are declared as top-level globals in browser scripts.
      'no-redeclare': ['error', { builtinGlobals: false }]
    }
  },
  {
    // Playwright callbacks evaluated in the browser (addInitScript / evaluate) use browser globals.
    files: ['tests/e2e/**/*.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser }
    }
  }
];
