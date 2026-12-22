export async function resolve(specifier, context, nextResolve) {
    if (specifier === './adapter.js' && (context.parentURL?.endsWith('/src/index.js') || context.parentURL?.endsWith('/src/ui.js'))) {
        return { url: new URL('./mock-adapter.js', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === './ui.js' && context.parentURL?.endsWith('/src/index.js')) {
        return { url: new URL('./mock-ui.js', import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
}
