FROM node:22-alpine

RUN mkdir -p /usr/src/frontend

WORKDIR /usr/src/frontend

# Build tools for native npm modules. Not version-pinned: Alpine drops old package versions from its
# repositories, so a pin would break the build at the next node:22-alpine refresh.
# hadolint ignore=DL3018
RUN apk --no-cache add python3 make g++

# copy current workdir
COPY package.json package.json
COPY package-lock.json package-lock.json

# install packages
RUN npm ci && mv node_modules /tmp/node_modules

# copy entrypoint
COPY entrypoint.sh entrypoint.sh
# The build runs as the image's unprivileged `node` user (uid/gid 1000). It owns /usr/src so that webpack can
# still write its outputs beside the frontend (../web, ../nodeapp, ../desktopApp, ../api, ../android).
RUN chmod +x entrypoint.sh && chown node:node /usr/src /usr/src/frontend

USER 1000:1000

# A one-shot build (CMD runs `npm run build` and exits): there is no service to probe.
HEALTHCHECK NONE

ENTRYPOINT [ "/usr/src/frontend/entrypoint.sh" ]
CMD ["npm", "run", "build"]
