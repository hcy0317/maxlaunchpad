import type { Configuration } from 'webpack';

import { plugins } from './webpack.plugins';
import { rules } from './webpack.rules';

export function rendererConfig(_env: unknown, { mode }: Record<string, unknown>): Configuration {
  return {
    module: {
      rules: [
        ...rules,
        {
          test: /\.css$/,
          // Inline CSS maps duplicate the entire stylesheet in the production JS bundle.
          use: [
            'style-loader',
            { loader: 'css-loader', options: { sourceMap: mode !== 'production' } },
          ],
        },
      ],
    },
    plugins,
    resolve: {
      extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
    },
  };
}
