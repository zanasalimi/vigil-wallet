Pod::Spec.new do |s|
  s.name           = 'VigilSigner'
  s.version        = '0.1.0'
  s.summary        = 'Native signer surface of the Vigil core'
  s.license        = 'MIT'
  s.author         = 'Vigil'
  s.homepage       = 'https://github.com/zanasalimi/vigil-wallet'
  s.platforms      = { :ios => '16.4' }
  # The module hands non-Sendable sessions and controllers between the main actor and the core's
  # threads, which Swift 6 mode rejects; the language mode is set instead of left to the toolchain.
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # The Rust xcframework and its native Swift bindings, built with the signer surface.
  s.dependency 'CoreFfi'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  # The adapter that calls the key functions only compiles once the generated Swift bindings
  # contain them; until then the module builds without key support and reports it.
  core_ffi_ios = File.expand_path('../../core-ffi/ios', __dir__)
  keys_bound = Dir.glob(File.join(core_ffi_ios, '**', '*.swift')).any? do |file|
    File.read(file).include?('func provision(')
  end

  s.source_files = [
    '*.swift',
    'Logic/**/*.swift',
    'Core/**/*.swift',
    'Hardware/**/*.swift',
    'UI/**/*.swift',
    keys_bound ? 'WithKeys/**/*.swift' : 'WithoutKeys/**/*.swift'
  ]

  # The logos of sites Vigil knows, drawn in the signing sheet's domain chip.
  s.resource_bundles = { 'VigilSignerLogos' => ['Logos/*.png'] }

  s.test_spec 'Tests' do |test|
    test.source_files = 'Tests/**/*.swift'
    test.frameworks = 'XCTest'
  end
end
