const KEY_ABBREVIATION_ENTRIES = [
    ['description', 'desc'],
    ['configuration', 'cfg'],
    ['documentation', 'docs'],
    ['implementation', 'impl'],
    ['specification', 'spec'],
    ['repository', 'repo'],
    ['environment', 'env'],
    ['parameter', 'param'],
    ['parameters', 'params'],
    ['argument', 'arg'],
    ['arguments', 'args'],
    ['function', 'fn'],
    ['variable', 'var'],
    ['directory', 'dir'],
    ['database', 'db'],
    ['command', 'cmd'],
    ['library', 'lib'],
    ['utilities', 'utils'],
    ['utility', 'util'],
    ['maximum', 'max'],
    ['minimum', 'min'],
    ['authentication', 'auth'],
    ['authorization', 'authz'],
    ['development', 'dev'],
    ['production', 'prod'],
    ['temporary', 'temp'],
    ['reference', 'ref'],
    ['attribute', 'attr'],
    ['application', 'app'],
    ['information', 'info'],
    ['properties', 'props'],
    ['property', 'prop']
];
export const KEY_ABBREVIATIONS = new Map(KEY_ABBREVIATION_ENTRIES);
export function abbreviateKey(key) {
    if (key.length === 0) {
        return key;
    }
    return key
        .split('_')
        .map((segment) => KEY_ABBREVIATIONS.get(segment) ?? segment)
        .join('_');
}
//# sourceMappingURL=key-dictionary.js.map