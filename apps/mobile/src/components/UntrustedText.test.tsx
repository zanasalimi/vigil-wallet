import { render, screen } from '@testing-library/react-native';

import { UntrustedText } from './UntrustedText';

describe('UntrustedText', () => {
  it('labels the origin and says Vigil did not write the text', async () => {
    await render(<UntrustedText origin="app.uniswap.org">Swap tokens</UntrustedText>);
    expect(screen.getByText('From app.uniswap.org · not written by Vigil')).toBeOnTheScreen();
    expect(screen.getByText('Swap tokens')).toBeOnTheScreen();
  });

  it('draws sanitised text: invisible characters gone, length bounded', async () => {
    const hidden = String.fromCharCode(0x202e);
    await render(
      <UntrustedText origin="a.example" maxLength={6}>
        {`ab${hidden}cdefgh`}
      </UntrustedText>,
    );
    expect(screen.getByText('abcde…')).toBeOnTheScreen();
  });

  it('never turns text into a link or a data detector target', async () => {
    await render(<UntrustedText origin="a.example">https://evil.example 0x1234</UntrustedText>);
    const text = screen.getByText('https://evil.example 0x1234');
    expect(text).not.toHaveProp('onPress');
    expect(text).not.toHaveProp('dataDetectorType');
    expect(text).toHaveProp('selectable', false);
  });

  it('reads as one labelled block to a screen reader', async () => {
    await render(<UntrustedText origin="a.example">Hello</UntrustedText>);
    expect(screen.getByLabelText('From a.example, not written by Vigil: Hello')).toBeOnTheScreen();
  });
});
