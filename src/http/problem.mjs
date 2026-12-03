export const problem = (status,message) => Object.assign(new Error(message),{status});
