FROM oven/bun:1 AS build
WORKDIR /src
COPY package.json bun.lock* bun.lockb* ./
RUN bun install --frozen-lockfile --production
COPY src ./src
COPY tsconfig.json ./
RUN bun build --compile src/cli.ts --outfile /smial

FROM ubuntu:24.04
COPY --from=build /smial /usr/local/bin/smial
COPY e2e/run.sh /run.sh
RUN useradd --create-home dev
USER dev
CMD ["bash", "/run.sh"]
