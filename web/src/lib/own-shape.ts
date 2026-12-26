/**
 * An object that others then define accessors on, one viewer's each time (`Object.defineProperties`). V8 keeps the
 * accessors an object literal was last given with the literal's own shape, which lasts as long as the page: a closed
 * viewer's kept its whole scene. Under a prototype of its own, the object has a shape that goes when it does.
 */
export const ownShape = <T extends object>(fields: Partial<T>): T => Object.assign(Object.create({}), fields);
