Pod::Spec.new do |s|
  s.name           = 'PlexifyTV'
  s.version        = '1.0.0'
  s.summary        = 'Native parts of the Plexify Apple TV app: players, guide loading, storage and phone sign-in'
  s.license        = 'UNLICENSED'
  s.author         = 'Plexify'
  s.homepage       = 'https://www.tvwebplayer.com'
  s.platforms      = { :tvos => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # Plays what Apple's player can't: MKV, AVI, MPEG-TS files, DTS audio (LGPL)
  s.dependency 'TVVLCKit', '3.7.4'
  s.frameworks     = 'AVFoundation', 'AVKit', 'Network', 'Security', 'CryptoKit'
  s.libraries      = 'compression'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files   = '*.swift'
end
