Pod::Spec.new do |s|
  s.name           = 'VigilSigner'
  s.version        = '0.1.0'
  s.summary        = 'Native signer surface of the Vigil core'
  s.license        = 'MIT'
  s.author         = 'Vigil'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # The Rust xcframework and its native Swift bindings, built with the signer surface.
  s.dependency 'CoreFfi'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = '**/*.swift'
end
