export default {
    input: 'src/plugin.js',
    output: { file: 'dist/bundle.js', format: 'cjs', exports: 'named', sourcemap: false },
    external: ['@unbound-app/api'],
};
