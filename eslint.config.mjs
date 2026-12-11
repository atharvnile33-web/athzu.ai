import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'athz_workspace/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
